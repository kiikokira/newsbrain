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
  chatOllama,
  OllamaChatError,
  resolveBaseUrl,
  type ChatOllamaMessage,
} from "../../../../lib/ollama-server";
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
  base: string;
  model: string;
  contextLen: number;
  signal: AbortSignal;
}

/** AI同時実行1のためのサーバー内ミューテックス。 */
let tail: Promise<void> = Promise.resolve();
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  const prev = tail;
  let release!: () => void;
  tail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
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
  const data = await chatOllama({
    baseUrl: opts.base,
    model: opts.model,
    messages,
    format: "json",
    options: { num_ctx: opts.contextLen, num_predict: NUM_PREDICT },
    timeoutMs: OLLAMA_TIMEOUT_MS,
    signal: opts.signal,
  });
  return extractContent(data);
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
    // 修復再試行へ
  }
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
    // 下の共通失敗へ
  }
  throw new Error(UNKNOWN_MESSAGE);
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
  const model = typeof body.model === "string" && body.model.trim() !== "" ? body.model.trim() : env.ollamaModel;
  const base = resolveBaseUrl(typeof body.baseUrl === "string" ? body.baseUrl : undefined);
  try {
    assertLocalOllamaUrl(base);
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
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
        base,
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
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 502 });
  }
}
