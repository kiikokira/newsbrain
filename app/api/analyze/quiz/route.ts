/**
 * サーバー専用: 5問一括の客観問題生成（生成→監査→必要時修正→再監査の有界パイプライン）。
 * 通信は lib/ai/routeChat の chatAndRecord 経由（直接fetchしない）。
 * 同時実行1（withSlot）、共有問題バンク（D1/メモリ）で再利用する。
 * 不正な出力からは偽問題を作らず、502でエラーを返す。
 */
import { NextResponse } from "next/server";
import { getEnv } from "../../../../lib/env";
import {
  assertLocalOllamaUrl,
  OllamaChatError,
  resolveBaseUrl,
  type ChatOllamaMessage,
} from "../../../../lib/ollama-server";
import {
  CLOUD_DOWN_MESSAGE,
  FREE_EXHAUSTED_MESSAGE,
  chatAndRecord,
  isBindingMissingMessage,
  isFreeExhaustedMessage,
  resolveRequestModel,
} from "../../../../lib/ai/routeChat";
import { withSlot } from "../../../../lib/mutex";
import { cacheKey, hashArticle } from "../../../../lib/cache";
import {
  QUIZ_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildQuizAuditMessages,
  buildQuizMessages,
  buildQuizReviseMessages,
} from "../../../../lib/prompts";
import {
  ObjectiveQuizSetSchema,
  QuizAuditResultSchema,
  type ObjectiveQuiz,
  type ObjectiveQuizSet,
  type QuizAuditIssue,
  type QuizAuditResult,
} from "../../../../lib/schemas";
import { ungroundedNumbers } from "../../../../lib/objective-grounding";
import { normalizeObjectiveQuizSetInput } from "../../../../lib/quiz-normalize";
import { getQuizBank, putQuizBank } from "../../../../lib/quiz-bank";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";
export const QUALITY_CHECK_FAILED_MESSAGE =
  "問題の品質確認を通過できませんでした。少し時間をおいて、もう一度お試しください。";

class QualityCheckError extends Error {
  constructor() {
    super(QUALITY_CHECK_FAILED_MESSAGE);
    this.name = "QualityCheckError";
  }
}

const NUM_PREDICT = 4096;
const QUIZ_SOURCE_LIMIT = 4000;

interface StageCall {
  model: string;
  contextLen: number;
  signal: AbortSignal;
}

/** 入力文字数の上限: contextから出力分を差し引いた概算（日本語2字≒1token）。 */
export function inputBudgetChars(contextLen: number): number {
  return Math.max(1500, (contextLen - NUM_PREDICT - 500) * 2);
}

function extractJson(text: unknown): unknown {
  const raw = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("JSONとして読めませんでした");
  return JSON.parse(raw.slice(start, end + 1));
}

async function chatContent(
  messages: ChatOllamaMessage[],
  opts: StageCall,
): Promise<string> {
  return chatAndRecord(messages, {
    model: opts.model,
    contextLen: opts.contextLen,
    maxTokens: NUM_PREDICT,
    signal: opts.signal,
    kind: "quiz",
  });
}

/** スキーマと数値グラウンディングを満たす5問セットだけを返す。 */
function parseObjectiveSet(raw: unknown, source: string): ObjectiveQuizSet | null {
  const parsed = ObjectiveQuizSetSchema.safeParse(normalizeObjectiveQuizSetInput(raw));
  if (!parsed.success) return null;
  for (const question of parsed.data.questions) {
    if (ungroundedNumbers(question, source).length > 0) return null;
  }
  return parsed.data;
}

function parseQuizSetText(text: string, source: string): ObjectiveQuizSet | null {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return null;
  }
  return parseObjectiveSet(raw, source);
}

/** 1回生成し、不正（JSON崩れ・スキーマ不一致・数値不一致）なら修復再試行1回。 */
async function generateQuiz(
  source: string,
  opts: StageCall,
): Promise<ObjectiveQuizSet> {
  const messages = buildQuizMessages(source);
  const first = await chatContent(messages, opts);
  const firstSet = parseQuizSetText(first, source);
  if (firstSet) return firstSet;

  const second = await chatContent(
    [
      ...messages,
      { role: "assistant", content: first },
      { role: "user", content: STAGE_RETRY_SUFFIX },
    ],
    opts,
  );
  const secondSet = parseQuizSetText(second, source);
  if (secondSet) return secondSet;
  throw new Error(UNKNOWN_MESSAGE);
}

function parseAuditText(text: string): QuizAuditResult | null {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return null;
  }
  const parsed = QuizAuditResultSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** 監査を1回実行し、JSON/スキーマ不正なら修復再試行1回。2回とも不正なら品質確認失敗。 */
async function runAudit(
  questions: ObjectiveQuiz[],
  source: string,
  opts: StageCall,
): Promise<QuizAuditResult> {
  const messages = buildQuizAuditMessages({ source, questions });
  const first = await chatContent(messages, opts);
  const firstAudit = parseAuditText(first);
  if (firstAudit) return firstAudit;

  const second = await chatContent(
    [
      ...messages,
      { role: "assistant", content: first },
      { role: "user", content: STAGE_RETRY_SUFFIX },
    ],
    opts,
  );
  const secondAudit = parseAuditText(second);
  if (secondAudit) return secondAudit;
  throw new QualityCheckError();
}

/** 修正版を1回生成し、正規化・スキーマ・数値グラウンディング不合格なら修復再試行1回。 */
async function runRevision(
  questions: ObjectiveQuiz[],
  issues: QuizAuditIssue[],
  source: string,
  opts: StageCall,
): Promise<ObjectiveQuizSet> {
  const messages = buildQuizReviseMessages({ source, questions, issues });
  const first = await chatContent(messages, opts);
  const firstSet = parseQuizSetText(first, source);
  if (firstSet) return firstSet;

  const second = await chatContent(
    [
      ...messages,
      { role: "assistant", content: first },
      { role: "user", content: STAGE_RETRY_SUFFIX },
    ],
    opts,
  );
  const secondSet = parseQuizSetText(second, source);
  if (secondSet) return secondSet;
  throw new QualityCheckError();
}

/**
 * 生成→監査。criticalが無くapprovedなら生成結果を採用。
 * criticalがあれば修正→再監査し、合格した修正版だけを返す。
 */
async function generateVerifiedQuiz(
  source: string,
  opts: StageCall,
): Promise<ObjectiveQuizSet> {
  const base = await generateQuiz(source, opts);
  const audit = await runAudit(base.questions, source, opts);
  const criticalIssues = audit.issues.filter(
    (issue) => issue.severity === "critical",
  );
  if (criticalIssues.length === 0 && audit.approved === true) return base;

  const revised = await runRevision(
    base.questions,
    criticalIssues,
    source,
    opts,
  );
  const reAudit = await runAudit(revised.questions, source, opts);
  const remainingCritical = reAudit.issues.some(
    (issue) => issue.severity === "critical",
  );
  if (reAudit.approved === true && !remainingCritical) return revised;
  throw new QualityCheckError();
}

async function readBankedSet(
  key: string,
  source: string,
): Promise<ObjectiveQuizSet | null> {
  try {
    const payload = await getQuizBank(key);
    if (payload === null) return null;
    return parseObjectiveSet(payload, source);
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  let body: { text?: unknown; model?: unknown; baseUrl?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  if (typeof body.text !== "string" || body.text.trim() === "") {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  const text = body.text;
  const env = getEnv();
  let model: string;
  let isCloudModel = false;
  try {
    const resolved = resolveRequestModel(body.model);
    model = resolved.model;
    isCloudModel = resolved.isCloudModel;
  } catch {
    return NextResponse.json(
      { message: "有料モデルはWorkers Freeでは利用できません" },
      { status: 400 },
    );
  }
  if (!isCloudModel) {
    const base = resolveBaseUrl(
      typeof body.baseUrl === "string" ? body.baseUrl : undefined,
    );
    try {
      assertLocalOllamaUrl(base);
    } catch {
      return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
    }
  }

  const budget = inputBudgetChars(env.contextLen);
  const source = text
    .trim()
    .slice(0, Math.min(QUIZ_SOURCE_LIMIT, budget));
  const key = cacheKey(hashArticle(source), model, QUIZ_PROMPT_VERSION);

  const cached = await readBankedSet(key, source);
  if (cached) {
    return NextResponse.json({ questions: cached.questions, fromCache: true });
  }

  try {
    const result = await withSlot(
      async (): Promise<{ questions: ObjectiveQuiz[]; fromCache: boolean }> => {
        const banked = await readBankedSet(key, source);
        if (banked) {
          return { questions: banked.questions, fromCache: true };
        }
        const opts: StageCall = {
          model,
          contextLen: env.contextLen,
          signal: request.signal,
        };
        const data = await generateVerifiedQuiz(source, opts);
        const set: ObjectiveQuizSet = { questions: data.questions };
        try {
          await putQuizBank({
            key,
            promptVersion: QUIZ_PROMPT_VERSION,
            model,
            payload: set,
          });
        } catch {
          // バンク保存失敗でも生成結果は返す
        }
        return { questions: set.questions, fromCache: false };
      },
    );
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof QualityCheckError) {
      return NextResponse.json(
        { message: QUALITY_CHECK_FAILED_MESSAGE },
        { status: 502 },
      );
    }
    if (e instanceof OllamaChatError) {
      const message =
        e.code === "NO_MODEL" ? NO_MODEL_MESSAGE : OLLAMA_DOWN_MESSAGE;
      return NextResponse.json({ message }, { status: 502 });
    }
    const message = e instanceof Error ? e.message : UNKNOWN_MESSAGE;
    if (message === NO_MODEL_MESSAGE || message === OLLAMA_DOWN_MESSAGE) {
      return NextResponse.json({ message }, { status: 502 });
    }
    if (isFreeExhaustedMessage(message)) {
      return NextResponse.json({ message: FREE_EXHAUSTED_MESSAGE }, { status: 429 });
    }
    if (isBindingMissingMessage(message)) {
      return NextResponse.json({ message: CLOUD_DOWN_MESSAGE }, { status: 502 });
    }
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 502 });
  }
}
