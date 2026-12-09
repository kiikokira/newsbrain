/**
 * サーバー専用: 小論文問題生成（essay 3問のみ・kind付き）。
 * 通信は lib/ollama-server の共有ヘルパー chatOllama に集約し、
 * 直接fetchしない。同時実行1（サーバー内ミューテックス）、
 * 前方chunk優先、24hキャッシュ、format:"json"＋Zod検証＋修復再試行1回。
 * AI不通時は指定文言のみで偽結果なし。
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
import { chunkText, pickPrimaryChunks } from "../../../../lib/chunk";
import { cacheGet, cacheKey, cacheSet, hashArticle } from "../../../../lib/cache";
import {
  QUIZ_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildQuizEssayMessages,
} from "../../../../lib/prompts";
import {
  ESSAY_AXES,
  ESSAY_KINDS,
  QuizEssaySchema,
  type QuizEssay,
} from "../../../../lib/schemas";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const OLLAMA_TIMEOUT_MS = 120_000;
const NUM_PREDICT = 2048;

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

function extractContent(data: unknown): string {
  const content = (data as { message?: { content?: unknown } } | null)?.message
    ?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new Error("JSONとして読めませんでした");
  }
  return content;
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

/** 小論文問題を1段階で実行する。JSON崩れ時は修復再試行1回のみ。 */
async function runQuiz(
  messages: ChatOllamaMessage[],
  opts: StageCall,
): Promise<QuizEssay> {
  const first = await chatContent(messages, opts);
  try {
    const parsed = QuizEssaySchema.safeParse(extractJson(first));
    if (parsed.success) return parsed.data;
  } catch {
    // 正規化パースへ
  }
  const norm1 = normalizeQuizEssayText(first);
  if (norm1) return norm1;
  const second = await chatContent(
    [
      ...messages,
      { role: "assistant", content: first },
      { role: "user", content: STAGE_RETRY_SUFFIX },
    ],
    opts,
  );
  try {
    const parsed = QuizEssaySchema.safeParse(extractJson(second));
    if (parsed.success) return parsed.data;
  } catch {
    // 正規化パースへ
  }
  const norm2 = normalizeQuizEssayText(second);
  if (norm2) return norm2;
  throw new Error(UNKNOWN_MESSAGE);
}

/**
 * AIの表記ゆれを吸収してQuizEssayへ正規化する。
 * kind/axesの前後空白を丸め、question≦300字・rubricHints≦200字／観点に切り詰め、
 * essay以外の旧型（choice/truefalse/short）は捨てる。
 * 3問・kind被り2件までの仕様を満たすものだけ残す。
 * 満たせないものは捨てる（偽の問題は作らない）。
 */
function normalizeQuizEssayText(text: string): QuizEssay | null {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const list = (raw as { questions?: unknown }).questions;
  if (!Array.isArray(list)) return null;
  const out: QuizEssay["questions"] = [];
  for (const q of list.slice(0, 10)) {
    if (typeof q !== "object" || q === null) continue;
    const o = q as Record<string, unknown>;
    const kind = typeof o.kind === "string" ? o.kind.trim() : "";
    if (!(ESSAY_KINDS as readonly string[]).includes(kind)) continue;
    const question =
      typeof o.question === "string" ? o.question.trim().slice(0, 300) : "";
    if (question === "") continue;
    if (!Array.isArray(o.axes)) continue;
    const axes = [...new Set(
      (o.axes as unknown[])
        .filter((a): a is string => typeof a === "string")
        .map((a) => a.trim())
        .filter((a) => (ESSAY_AXES as readonly string[]).includes(a)),
    )].slice(0, 4);
    if (axes.length < 3) continue;
    const hintsRaw =
      typeof o.rubricHints === "object" && o.rubricHints !== null
        ? (o.rubricHints as Record<string, unknown>)
        : {};
    const rubricHints: Record<string, string> = {};
    for (const axis of axes) {
      const hint = hintsRaw[axis];
      if (typeof hint !== "string" || hint.trim() === "") continue;
      rubricHints[axis] = hint.trim().slice(0, 200);
    }
    if (axes.some((axis) => typeof rubricHints[axis] !== "string")) continue;
    out.push({
      kind: kind as QuizEssay["questions"][number]["kind"],
      question,
      axes: axes as QuizEssay["questions"][number]["axes"],
      rubricHints: rubricHints as QuizEssay["questions"][number]["rubricHints"],
    });
  }
  const parsed = QuizEssaySchema.safeParse({ questions: out });
  return parsed.success ? parsed.data : null;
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
    return NextResponse.json({ message: "有料モデルはWorkers Freeでは利用できません" }, { status: 400 });
  }
  if (!isCloudModel) {
    const base = resolveBaseUrl(typeof body.baseUrl === "string" ? body.baseUrl : undefined);
    try {
      assertLocalOllamaUrl(base);
    } catch {
      return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
    }
  }

  const chunks = chunkText(text);
  if (chunks.length === 0) {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  // 前方chunk優先: 先頭から最大3件を入力予算内に収める
  const primary = pickPrimaryChunks(chunks).join("\n\n").slice(0, inputBudgetChars(env.contextLen));

  const key = cacheKey(hashArticle(text), model, QUIZ_PROMPT_VERSION);
  const cached = cacheGet<QuizEssay>(key);
  if (cached) return NextResponse.json({ ...cached, fromCache: true });

  try {
    const result = await withSlot(async (): Promise<QuizEssay> => {
      const opts: StageCall = {
        model,
        contextLen: env.contextLen,
        signal: request.signal,
      };
      const data = await runQuiz(buildQuizEssayMessages(primary), opts);
      return {
        questions: data.questions.map((q) => ({
          kind: q.kind,
          question: q.question.slice(0, 300),
          axes: [...q.axes],
          rubricHints: Object.fromEntries(
            Object.entries(q.rubricHints).map(([axis, hint]) => [axis, hint.slice(0, 200)]),
          ) as QuizEssay["questions"][number]["rubricHints"],
        })),
      };
    });
    cacheSet(key, result);
    return NextResponse.json({ ...result, fromCache: false });
  } catch (e) {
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
