/**
 * サーバー専用: 理解度問題生成（choice/truefalse/shortの各型1問以上）。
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
  buildQuizMessages,
} from "../../../../lib/prompts";
import { QuizSchema, type Quiz } from "../../../../lib/schemas";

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

function extractJson(text: string): unknown {
  const raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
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

/** 理解度問題を1段階で実行する。JSON崩れ時は修復再試行1回のみ。 */
async function runQuiz(
  messages: ChatOllamaMessage[],
  opts: StageCall,
): Promise<Quiz> {
  const first = await chatContent(messages, opts);
  try {
    const parsed = QuizSchema.safeParse(extractJson(first));
    if (parsed.success) return parsed.data;
  } catch {
    // 正規化パースへ
  }
  const norm1 = normalizeQuizText(first);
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
    const parsed = QuizSchema.safeParse(extractJson(second));
    if (parsed.success) return parsed.data;
  } catch {
    // 正規化パースへ
  }
  const norm2 = normalizeQuizText(second);
  if (norm2) return norm2;
  throw new Error(UNKNOWN_MESSAGE);
}

/**
 * AIの表記ゆれを吸収してQuizへ正規化する。
 * 〇/◯→○、✕/✖→×の丸め、choice回答の前後空白の丸めを行い、
 * 仕様（各型1問以上・choice回答は選択肢と一致）を満たすものだけ残す。
 * 満たせないものは捨てる（偽の問題は作らない）。
 */
function normalizeQuizText(text: string): Quiz | null {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const list = (raw as { questions?: unknown }).questions;
  if (!Array.isArray(list)) return null;
  const out: Quiz["questions"] = [];
  for (const q of list.slice(0, 10)) {
    if (typeof q !== "object" || q === null) continue;
    const o = q as Record<string, unknown>;
    const type = typeof o.type === "string" ? o.type.trim() : "";
    if (type !== "choice" && type !== "truefalse" && type !== "short") continue;
    const question = typeof o.question === "string" ? o.question.trim().slice(0, 300) : "";
    let answer = typeof o.answer === "string" ? o.answer.trim().slice(0, 300) : "";
    const explanation = typeof o.explanation === "string" ? o.explanation.trim().slice(0, 600) : "";
    if (question === "" || answer === "" || explanation === "") continue;
    if (type === "choice") {
      if (!Array.isArray(o.choices)) continue;
      const choices = (o.choices as unknown[])
        .filter((c): c is string => typeof c === "string" && c.trim() !== "")
        .map((c) => c.trim().slice(0, 200));
      if (choices.length < 2 || !choices.includes(answer)) continue;
      out.push({ type, question, choices, answer, explanation });
    } else if (type === "truefalse") {
      const norm = answer.replace(/[〇◯]/g, "○").replace(/[✕✖✗xX]/g, "×");
      if (norm !== "○" && norm !== "×") continue;
      out.push({ type, question, answer: norm, explanation });
    } else {
      out.push({ type, question, answer, explanation });
    }
  }
  const parsed = QuizSchema.safeParse({ questions: out });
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
  const cached = cacheGet<Quiz>(key);
  if (cached) return NextResponse.json({ ...cached, fromCache: true });

  try {
    const result = await withSlot(async (): Promise<Quiz> => {
      const opts: StageCall = {
        model,
        contextLen: env.contextLen,
        signal: request.signal,
      };
      const data = await runQuiz(buildQuizMessages(primary), opts);
      return {
        questions: data.questions.map((q) => ({
          type: q.type,
          question: q.question.slice(0, 300),
          ...(q.choices ? { choices: q.choices.map((c) => c.slice(0, 200)) } : {}),
          answer: q.answer.slice(0, 300),
          explanation: q.explanation.slice(0, 600),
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
