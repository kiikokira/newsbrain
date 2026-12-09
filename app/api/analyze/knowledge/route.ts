/**
 * サーバー専用: 知識自動蓄積（knowledge-v1・遅延1 call）。
 * 復習の採点完了後にreviewからfire-and-forgetで呼ばれる想定（自動triggerはTask 8）。
 * 入力は要点＋抜粋のみ（回答全文・記事全文の再送禁止）。
 * 通信は lib/ai/routeChat の chatAndRecord に集約し、直接fetchしない。
 * kind:"knowledge" でusage記録、24hキャッシュ、修復再試行1回。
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
import { cacheGet, cacheKey, cacheSet, hashArticle } from "../../../../lib/cache";
import { compressExcerpt } from "../../../../lib/essay";
import {
  KNOWLEDGE_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildKnowledgeMessages,
} from "../../../../lib/prompts";
import { KnowledgeSchema, type Knowledge } from "../../../../lib/schemas";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const NUM_PREDICT = 2048;

/** 回答要点の上限（全文再送禁止のため要点400字まで）。 */
const ANSWER_POINTS_LIMIT = 400;
/** 確定済み要約の上限（Neurons節約のため）。 */
const SUMMARY_LIMIT = 1000;
/** 確定済み要点の上限（件数・各件字数）。 */
const POINTS_MAX_COUNT = 10;
const POINTS_ITEM_LIMIT = 300;

export interface KnowledgeRequestInput {
  excerpt: string;
  summary: string;
  points: string[];
  answerPoints: string;
}

/**
 * 知識生成の要求bodyを検証・正規化する（純粋部・テスト用にexport）。
 * excerptは800字・answerPointsは400字に切り詰める（全文再送禁止）。
 * 不正ならnull（routeは400＋「確認できない」で返す）。
 */
export function parseKnowledgeInput(body: unknown): KnowledgeRequestInput | null {
  if (typeof body !== "object" || body === null) return null;
  const o = body as Record<string, unknown>;
  if (typeof o.excerpt !== "string" || o.excerpt.trim() === "") return null;
  if (typeof o.summary !== "string" || o.summary.trim() === "") return null;
  if (!Array.isArray(o.points) || o.points.length === 0) return null;
  if (typeof o.answerPoints !== "string" || o.answerPoints.trim() === "") {
    return null;
  }
  const points = (o.points as unknown[])
    .filter((p): p is string => typeof p === "string" && p.trim() !== "")
    .slice(0, POINTS_MAX_COUNT)
    .map((p) => p.trim().slice(0, POINTS_ITEM_LIMIT));
  if (points.length === 0) return null;
  return {
    excerpt: compressExcerpt(o.excerpt, 800),
    summary: o.summary.trim().slice(0, SUMMARY_LIMIT),
    points,
    answerPoints: o.answerPoints.trim().slice(0, ANSWER_POINTS_LIMIT),
  };
}

function extractJson(text: unknown): unknown {
  const raw = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("JSONとして読めませんでした");
  return JSON.parse(raw.slice(start, end + 1));
}

/** 知識を1段階で実行する。JSON崩れ時は修復再試行1回のみ。 */
async function runKnowledge(
  input: KnowledgeRequestInput,
  opts: { model: string; contextLen: number; signal: AbortSignal },
): Promise<Knowledge> {
  const messages = buildKnowledgeMessages(input);
  const chat = (extra: ChatOllamaMessage[]) =>
    chatAndRecord([...messages, ...extra], {
      model: opts.model,
      contextLen: opts.contextLen,
      maxTokens: NUM_PREDICT,
      signal: opts.signal,
      kind: "knowledge",
    });
  const first = await chat([]);
  const parsedFirst = KnowledgeSchema.safeParse(extractJsonOrNull(first));
  if (parsedFirst.success) return parsedFirst.data;
  const second = await chat([
    { role: "assistant", content: first },
    { role: "user", content: STAGE_RETRY_SUFFIX },
  ]);
  // 修復再試行の後は厳密に検証する（偽の知識を作らない）。
  return KnowledgeSchema.parse(extractJson(second));
}

function extractJsonOrNull(text: string): unknown {
  try {
    return extractJson(text);
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = (await request.json()) as unknown;
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  const input = parseKnowledgeInput(body);
  if (!input) {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }

  const env = getEnv();
  let model: string;
  let isCloudModel = false;
  try {
    const resolved = resolveRequestModel(
      (body as Record<string, unknown>).model,
    );
    model = resolved.model;
    isCloudModel = resolved.isCloudModel;
  } catch {
    return NextResponse.json({ message: "有料モデルはWorkers Freeでは利用できません" }, { status: 400 });
  }
  if (!isCloudModel) {
    const base = resolveBaseUrl(
      typeof (body as Record<string, unknown>).baseUrl === "string"
        ? ((body as Record<string, unknown>).baseUrl as string)
        : undefined,
    );
    try {
      assertLocalOllamaUrl(base);
    } catch {
      return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
    }
  }

  // 24hキャッシュ（key=要点＋抜粋＋model＋knowledge-v1）。命中時は再生成しない。
  const canonical = JSON.stringify(input);
  const key = cacheKey(hashArticle(canonical), model, KNOWLEDGE_PROMPT_VERSION);
  const cached = cacheGet<Knowledge>(key);
  if (cached) return NextResponse.json({ ...cached, fromCache: true });

  try {
    const result = await withSlot(() =>
      runKnowledge(input, {
        model,
        contextLen: env.contextLen,
        signal: request.signal,
      }),
    );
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
