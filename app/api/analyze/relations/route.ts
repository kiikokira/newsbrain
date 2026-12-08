/**
 * サーバー専用: 関連提案（新着記事→既存記事の辺をAIが1件ずつ順次提案）。
 * 通信は lib/ollama-server の共有ヘルパー chatOllama に集約し、
 * 直接fetchしない。同時実行1（サーバー内ミューテックス）、
 * 前方chunk優先、24hキャッシュ、format:"json"＋Zod検証＋修復再試行1回。
 * 型6種＋根拠必須。0.6以上=接続、0.4〜0.6=候補、0.4未満は破棄する。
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
  RELATIONS_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildRelationsMessages,
} from "../../../../lib/prompts";
import {
  RELATION_TYPES,
  RelationsSchema,
  type Relations,
} from "../../../../lib/schemas";
import { CANDIDATE_THRESHOLD } from "../../../../lib/graph";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const OLLAMA_TIMEOUT_MS = 120_000;
const NUM_PREDICT = 1536;
const MAX_CANDIDATES = 20;

interface StageCall {
  model: string;
  contextLen: number;
  signal: AbortSignal;
}

interface CandidateInput {
  id: string;
  title: string;
  summary: string;
  category: string;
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
    kind: "relations",
  });
}

/** 関連提案を1段階で実行する。JSON崩れ時は修復再試行1回のみ。 */
async function runRelations(
  messages: ChatOllamaMessage[],
  opts: StageCall,
): Promise<Relations> {
  const first = await chatContent(messages, opts);
  try {
    const parsed = RelationsSchema.safeParse(extractJson(first));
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
    const parsed = RelationsSchema.safeParse(extractJson(second));
    if (parsed.success) return parsed.data;
  } catch {
    // 下の共通失敗へ
  }
  throw new Error(UNKNOWN_MESSAGE);
}

function sanitizeCandidate(raw: unknown): CandidateInput | null {
  if (typeof raw !== "object" || raw === null) return null;
  const c = raw as Record<string, unknown>;
  if (typeof c.id !== "string" || c.id.trim() === "") return null;
  if (typeof c.title !== "string" || c.title.trim() === "") return null;
  return {
    id: c.id.trim(),
    title: c.title.trim().slice(0, 120),
    summary: typeof c.summary === "string" ? c.summary.trim().slice(0, 400) : "",
    category: typeof c.category === "string" ? c.category.trim().slice(0, 40) : "",
  };
}

export async function POST(request: Request) {
  let body: {
    newId?: unknown;
    text?: unknown;
    candidates?: unknown;
    model?: unknown;
    baseUrl?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  if (typeof body.text !== "string" || body.text.trim() === "") {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  if (!Array.isArray(body.candidates)) {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  const text = body.text;
  const newId = typeof body.newId === "string" ? body.newId : null;
  const candidates = body.candidates
    .map(sanitizeCandidate)
    .filter((c): c is CandidateInput => c !== null)
    .filter((c) => c.id !== (newId ?? ""))
    .slice(0, MAX_CANDIDATES);
  // 候補が空でも案内できるよう空配列で返す（UI側で案内表示）。
  if (candidates.length === 0) {
    return NextResponse.json({ newId, edges: [], fromCache: false });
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

  const chunks = chunkText(text);
  if (chunks.length === 0) {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  // 前方chunk優先: 先頭から最大3件を入力予算内に収める
  const primary = pickPrimaryChunks(chunks).join("\n\n").slice(0, inputBudgetChars(env.contextLen));
  const candidatesText = candidates
    .map(
      (c) =>
        `【ID】${c.id}\n【タイトル】${c.title}${c.category !== "" ? `\n【カテゴリ】${c.category}` : ""}${c.summary !== "" ? `\n【概要】${c.summary}` : ""}`,
    )
    .join("\n---\n")
    .slice(0, 6000);

  const key = cacheKey(
    hashArticle(`${text}\n${candidates.map((c) => c.id).join(",")}`),
    model,
    RELATIONS_PROMPT_VERSION,
  );
  const cached = cacheGet<Relations>(key);
  if (cached) {
    return NextResponse.json({ newId, edges: cached.edges, fromCache: true });
  }

  try {
    const result = await withSlot(async (): Promise<Relations> => {
      const opts: StageCall = {
        model,
        contextLen: env.contextLen,
        signal: request.signal,
      };
      const data = await runRelations(buildRelationsMessages(primary, candidatesText), opts);
      const known = new Set(candidates.map((c) => c.id));
      // 型＋根拠必須、候補外ID除外、0.4未満は破棄
      const edges = data.edges
        .filter((e) => known.has(e.toId))
        .filter((e) => (RELATION_TYPES as readonly string[]).includes(e.type))
        .filter((e) => e.reason.trim() !== "")
        .filter((e) => Number.isFinite(e.score) && e.score >= CANDIDATE_THRESHOLD)
        .map((e) => ({
          toId: e.toId,
          type: e.type,
          reason: e.reason.trim().slice(0, 500),
          score: Math.max(0, Math.min(1, Math.round(e.score * 100) / 100)),
        }))
        .slice(0, MAX_CANDIDATES);
      return { edges };
    });
    cacheSet(key, result);
    return NextResponse.json({ newId, edges: result.edges, fromCache: false });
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
