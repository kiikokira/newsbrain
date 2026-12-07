/**
 * サーバー専用: 概要分析（要約・要点・背景）。
 * ブラウザから直接Ollamaを呼ばず、このrouteがOllamaへfetchする。
 * lib/ollama-server経由（resolveBaseUrl/assertLocalOllamaUrl）でのみ接続する。
 * 同時実行1（サーバー内ミューテックス）、前方chunk優先、24hキャッシュ、
 * format:"json"＋検証＋再試行1回。AI不通時は指定文言のみで偽結果なし。
 */
import { NextResponse } from "next/server";
import { getEnv } from "../../../../lib/env";
import {
  assertLocalOllamaUrl,
  resolveBaseUrl,
} from "../../../../lib/ollama-server";
import { chunkText, pickPrimaryChunks } from "../../../../lib/chunk";
import { cacheGet, cacheKey, cacheSet, hashArticle } from "../../../../lib/cache";
import {
  OVERVIEW_RETRY_SUFFIX,
  PROMPT_VERSION,
  buildOverviewMessages,
} from "../../../../lib/prompts";
import { OverviewSchema, type Overview } from "../../../../lib/schemas";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const OLLAMA_TIMEOUT_MS = 120_000;
const NUM_PREDICT = 1024;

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

interface ChatMessage {
  role: string;
  content: string;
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

async function chatOnce(
  base: string,
  model: string,
  messages: ChatMessage[],
  contextLen: number,
  signal: AbortSignal,
): Promise<string> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        format: "json",
        options: { num_ctx: contextLen, num_predict: NUM_PREDICT },
      }),
      signal: controller.signal,
    });
    if (res.status === 404) {
      const err = new Error(NO_MODEL_MESSAGE) as Error & { code?: string };
      err.code = "NO_MODEL";
      throw err;
    }
    if (!res.ok) throw new Error(OLLAMA_DOWN_MESSAGE);
    const data = (await res.json().catch(() => null)) as {
      message?: { content?: unknown };
    } | null;
    const content = data?.message?.content;
    if (typeof content !== "string" || content.trim() === "") {
      throw new Error("JSONとして読めませんでした");
    }
    return content;
  } catch (e) {
    if (e instanceof Error && (e as Error & { code?: string }).code === "NO_MODEL") throw e;
    if (signal.aborted) throw new Error(OLLAMA_DOWN_MESSAGE);
    if (e instanceof Error && (e.message === OLLAMA_DOWN_MESSAGE || e.message === NO_MODEL_MESSAGE)) {
      throw e;
    }
    throw new Error(OLLAMA_DOWN_MESSAGE);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

function tryParseOverview(content: string): Overview | null {
  try {
    const parsed = OverviewSchema.safeParse(extractJson(content));
    return parsed.success ? parsed.data : null;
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

  const key = cacheKey(hashArticle(text), model, PROMPT_VERSION);
  const cached = cacheGet<Overview>(key);
  if (cached) return NextResponse.json({ ...cached, fromCache: true });

  try {
    const result = await withSlot(async (): Promise<Overview> => {
      const messages = buildOverviewMessages(primary);
      const first = await chatOnce(base, model, messages, env.contextLen, request.signal);
      const ok = tryParseOverview(first);
      if (ok) return ok;
      // JSON崩れは再試行1回のみ
      const retryMessages: ChatMessage[] = [
        ...messages,
        { role: "assistant", content: first },
        { role: "user", content: OVERVIEW_RETRY_SUFFIX },
      ];
      const second = await chatOnce(base, model, retryMessages, env.contextLen, request.signal);
      const ok2 = tryParseOverview(second);
      if (ok2) return ok2;
      throw new Error(UNKNOWN_MESSAGE);
    });
    cacheSet(key, result);
    return NextResponse.json({ ...result, fromCache: false });
  } catch (e) {
    const message = e instanceof Error ? e.message : UNKNOWN_MESSAGE;
    if (message === NO_MODEL_MESSAGE) {
      return NextResponse.json({ message }, { status: 502 });
    }
    if (message === OLLAMA_DOWN_MESSAGE) {
      return NextResponse.json({ message }, { status: 502 });
    }
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 502 });
  }
}
