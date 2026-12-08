/**
 * サーバー専用: 保存記事を根拠にした質問応答。
 * クライアントが retrieve() で選んだ最大5件の要約だけを受け取り、
 * Ollamaに答えさせる。外部検索は行わず、根拠不足は追加案内にする。
 * AI不通時は指定文言のみで偽結果なし。
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnv } from "../../../../lib/env";
import {
  assertLocalOllamaUrl,
  OllamaChatError,
  resolveBaseUrl,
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
import {
  ASK_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildAskMessages,
} from "../../../../lib/prompts";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";
export const NO_DOCS_MESSAGE =
  "関連する保存記事が見つかりませんでした。分析画面で記事を取り込み、保存してからもう一度お試しください。";

const OLLAMA_TIMEOUT_MS = 120_000;
const NUM_PREDICT = 1536;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const DocSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().max(500).default(""),
  summary: z.string().max(2000).default(""),
});

const AskSchema = z.object({
  answer: z.string().trim().min(1).max(3000),
});

type AskDoc = z.infer<typeof DocSchema>;

interface AskCacheEntry {
  value: { answer: string; usedIds: string[] };
  expiresAt: number;
}

const askCache = new Map<string, AskCacheEntry>();

function hashText(text: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h1 ^= text.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(16);
}

function cacheKeyFor(q: string, docs: AskDoc[], model: string): string {
  return `${ASK_PROMPT_VERSION}:${model}:${hashText(`${q}\n---\n${docs.map((d) => d.id).join(",")}`)}`;
}

function cacheGetAsk(key: string): AskCacheEntry["value"] | null {
  const entry = askCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    askCache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSetAsk(key: string, value: AskCacheEntry["value"]): void {
  if (askCache.size > 200) askCache.clear();
  askCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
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

function buildContext(docs: AskDoc[]): string {
  return docs
    .map(
      (d, i) =>
        `【記事${i + 1} id=${d.id}】${d.title}\n${d.summary || "（要約なし）"}`,
    )
    .join("\n\n")
    .slice(0, 6000);
}

export async function POST(request: Request) {
  let body: { q?: unknown; docs?: unknown; model?: unknown; baseUrl?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  if (typeof body.q !== "string" || body.q.trim() === "") {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  const q = body.q.trim().slice(0, 1000);

  const rawDocs = Array.isArray(body.docs) ? body.docs : [];
  const docs: AskDoc[] = [];
  for (const raw of rawDocs.slice(0, 5)) {
    const parsed = DocSchema.safeParse(raw);
    if (parsed.success) docs.push(parsed.data);
  }

  // 根拠なしでは偽装しない。外部検索のふりもしない。
  if (docs.length === 0) {
    return NextResponse.json({ answer: NO_DOCS_MESSAGE, usedIds: [] });
  }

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

  const usedIds = docs.map((d) => d.id);
  const key = cacheKeyFor(q, docs, model);
  const cached = cacheGetAsk(key);
  if (cached) return NextResponse.json({ ...cached, fromCache: true });

  const context = buildContext(docs);
  const messages = buildAskMessages(q, context);

  async function chatOnce(extra: { role: string; content: string }[]): Promise<string> {
    const text = await chatAndRecord([...messages, ...extra], {
      model,
      contextLen: env.contextLen,
      maxTokens: NUM_PREDICT,
      signal: request.signal,
      kind: "ask",
    });
    return AskSchema.parse(extractJson(text)).answer;
  }

  try {
    const answer = await withSlot(async (): Promise<string> => {
      try {
        return await chatOnce([]);
      } catch {
        return await chatOnce([
          { role: "user", content: STAGE_RETRY_SUFFIX },
        ]);
      }
    });
    const value = { answer: answer.slice(0, 2000), usedIds };
    cacheSetAsk(key, value);
    return NextResponse.json({ ...value, fromCache: false });
  } catch (e) {
    if (e instanceof OllamaChatError) {
      const message =
        e.code === "NO_MODEL" ? NO_MODEL_MESSAGE : OLLAMA_DOWN_MESSAGE;
      return NextResponse.json({ message }, { status: 502 });
    }
    const message = e instanceof Error ? e.message : UNKNOWN_MESSAGE;
    if (message === FREE_EXHAUSTED_MESSAGE || message === "本日の無料枠を使い切りました。翌09:00(JST)以降に再試行してください。") {
      return NextResponse.json({ message: FREE_EXHAUSTED_MESSAGE }, { status: 429 });
    }
    if (isBindingMissingMessage(message)) {
      return NextResponse.json({ message: CLOUD_DOWN_MESSAGE }, { status: 502 });
    }
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 502 });
  }
}
