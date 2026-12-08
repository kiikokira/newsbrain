/**
 * サーバー専用: 概要分析（短文は要約→要点→背景の3段階、
 * 2000字以上の長文は各チャンク要約→束ね→要約→要点→背景の階層実行。
 * 要約対象は先頭6チャンクに cap し、mutex占有を有界にする）。
 * ブラウザから直接Ollamaを呼ばず、通信は lib/ollama-server の
 * 共有ヘルパー chatOllama（Task 2のchat経路と共用）に集約する。
 * 同時実行1（サーバー内ミューテックス）、前方chunk優先、24hキャッシュ、
 * 各段階は format:"json"＋Zod検証＋修復再試行1回。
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
import { chatAI } from "../../../../lib/ai/provider";
import { isAllowedModel, isBlockedPaidModel } from "../../../../lib/ai/models";
import { getDailyUsage, recordUsage } from "../../../../lib/ai/store";
import { DAILY_FREE_NEURONS, canRunAI } from "../../../../lib/ai/usage";
import { withSlot } from "../../../../lib/mutex";
import {
  chunkText,
  isHierarchicalInput,
  MAX_HIERARCHICAL_CHUNKS,
  pickPrimaryChunks,
} from "../../../../lib/chunk";
import { cacheGet, cacheKey, cacheSet, hashArticle } from "../../../../lib/cache";
import {
  PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildBackgroundMessages,
  buildChunkSummaryMessages,
  buildPointsMessages,
  buildSummaryMessages,
} from "../../../../lib/prompts";
import {
  BackgroundSchema,
  OverviewSchema,
  PointsSchema,
  SummarySchema,
  type Overview,
} from "../../../../lib/schemas";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";
export const FREE_EXHAUSTED_MESSAGE =
  "本日の無料枠を使い切りました。翌09:00(JST)以降に再試行してください。";
export const CLOUD_DOWN_MESSAGE =
  "クラウドAIに接続できません。デプロイ環境で実行するか、設定でモデルを見直してください。";

const OLLAMA_TIMEOUT_MS = 120_000;
const NUM_PREDICT = 2048;

/** 束ね中間文の上限（200字前後のチャンク要約を束ねる。設計書の微調整枠）。 */
export const INTERMEDIATE_BUNDLE_LIMIT = 3000;

/** 文末とみなす区切り（中間文の切り詰めを文境界に寄せるため）。 */
const SENTENCE_ENDS = ["。", "！", "？", "\n"];

/** 単独で上限を超えた要約を文境界で切り詰める（区切りがなければ硬切り）。 */
function truncateAtSentenceBoundary(summary: string, cap: number): string {
  if (cap <= 0) return "";
  if (summary.length <= cap) return summary;
  const head = summary.slice(0, cap);
  let cut = -1;
  for (const sep of SENTENCE_ENDS) {
    cut = Math.max(cut, head.lastIndexOf(sep));
  }
  if (cut >= 0) return head.slice(0, cut + 1);
  return head;
}

/**
 * チャンク要約を束ねて最終段階の入力にする。上限までは要約単位で丸ごと
 * だけ取り込み、途中で切って文を分断しない（前方優先、超過分は落とす）。
 * 先頭の1件だけで上限を超える場合のみ、その1件を文境界で切り詰める。
 * 空要素は除き、空配列は""を返す。呼び出し側は「確認できない」で偽結果なく扱う。
 */
export function buildIntermediateText(
  summaries: string[],
  limit: number = INTERMEDIATE_BUNDLE_LIMIT,
): string {
  const cap = Math.max(0, limit);
  const clean = summaries.map((s) => s.trim()).filter((s) => s !== "");
  if (clean.length === 0 || cap === 0) return "";
  const parts: string[] = [];
  let len = 0;
  for (const s of clean) {
    const add = (parts.length === 0 ? 0 : 2) + s.length;
    if (len + add > cap) {
      // 次の1件が入らない: まだ何も入っていなければ文境界で切り詰め、
      // そうでなければここで打ち切り（途中分割しない）。
      if (parts.length === 0) return truncateAtSentenceBoundary(s, cap);
      break;
    }
    parts.push(s);
    len += add;
  }
  return parts.join("\n\n");
}

interface StageSchema<T> {
  safeParse(value: unknown):
    | { success: true; data: T }
    | { success: false; error: unknown };
}

interface StageCall {
  model: string;
  contextLen: number;
  signal: AbortSignal;
  /** Workers AIのallowlist IDならtrue（baseUrl検証をスキップ）。 */
  isCloudModel: boolean;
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
  const daily = await getDailyUsage();
  if (!canRunAI(daily.totalNeurons, DAILY_FREE_NEURONS)) {
    throw new Error(FREE_EXHAUSTED_MESSAGE);
  }
  const r = await chatAI({
    model: opts.model,
    messages,
    json: true,
    maxTokens: NUM_PREDICT,
    contextLen: opts.contextLen,
    timeoutMs: OLLAMA_TIMEOUT_MS,
    signal: opts.signal,
  });
  const text = r.text;
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error("JSONとして読めませんでした");
  }
  // 使用量を記録（Workers AIのみ。OllamaはローカルでNeuronsを消費しない）。
  // 実測が取れれば実測、なければ推定。失敗しても分析は続ける。
  if (r.provider === "workers-ai" && typeof r.model === "string" && isAllowedModel(r.model)) {
    const inputChars = messages.map((m) => m.content.length).reduce((a, b) => a + b, 0);
    try {
      await recordUsage({
        model: r.model,
        inputTokens: Math.ceil(inputChars / 2),
        outputTokens: Math.ceil(text.length / 2),
        neurons: r.usage?.neurons,
        measured: !!r.usage?.measured,
        kind: "analyze",
      });
    } catch {
      // 記録失敗は無視（本体の分析を壊さない）
    }
  }
  return text;
}

function tryParse<T>(schema: StageSchema<T>, content: string): T | null {
  try {
    const parsed = schema.safeParse(extractJson(content));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** 1段階を実行する。各段階はJSON検証し、崩れたら修復再試行1回のみ。 */
async function runStage<T>(
  schema: StageSchema<T>,
  messages: ChatOllamaMessage[],
  opts: StageCall,
): Promise<T> {
  const first = await chatContent(messages, opts);
  const ok = tryParse(schema, first);
  if (ok) return ok;
  const second = await chatContent(
    [
      ...messages,
      { role: "assistant", content: first },
      { role: "user", content: STAGE_RETRY_SUFFIX },
    ],
    opts,
  );
  const ok2 = tryParse(schema, second);
  if (ok2) return ok2;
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
  const requested = typeof body.model === "string" ? body.model.trim() : "";
  if (isBlockedPaidModel(requested)) {
    return NextResponse.json({ message: "有料モデルはWorkers Freeでは利用できません" }, { status: 400 });
  }
  // 未指定時：本番(bindingあり)はWorkers既定、ローカルはOllama既定（既存互換）。
  const { hasAiBinding } = await import("../../../../lib/ai/routeChat");
  const hasBinding = hasAiBinding();
  const { DEFAULT_AI_MODEL } = await import("../../../../lib/ai/models");
  const rawModel = requested !== "" ? requested : hasBinding ? DEFAULT_AI_MODEL : env.ollamaModel;
  const isCloudModel = isAllowedModel(rawModel);
  const model = rawModel;
  // Ollama経路のみlocalhost検証（クラウドモデルはスキップして既存を壊さない）。
  if (!isCloudModel) {
    const base = resolveBaseUrl(typeof body.baseUrl === "string" ? body.baseUrl : undefined);
    try {
      assertLocalOllamaUrl(base);
    } catch {
      return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
    }
  }

  const daily = await getDailyUsage();
  if (!canRunAI(daily.totalNeurons, DAILY_FREE_NEURONS)) {
    return NextResponse.json({ message: FREE_EXHAUSTED_MESSAGE }, { status: 429 });
  }

  const chunks = chunkText(text);
  if (chunks.length === 0) {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  // 前方chunk優先: 全チャンクを入力予算内に収める（単一チャンクは従来通り）
  const primary = pickPrimaryChunks(chunks, chunks.length)
    .join("\n\n")
    .slice(0, inputBudgetChars(env.contextLen));

  const key = cacheKey(hashArticle(text), model, PROMPT_VERSION);
  const cached = cacheGet<Overview>(key);
  if (cached) return NextResponse.json({ ...cached, fromCache: true });

  try {
    const result = await withSlot(async (): Promise<Overview> => {
      const opts: StageCall = {
        model,
        contextLen: env.contextLen,
        signal: request.signal,
        isCloudModel,
      };
      // 単一チャンク相当（短文・tiny-tail）は従来通り3段階。階層経路は
      // 有効入力で判定し、要約対象は先頭MAX_HIERARCHICAL_CHUNKS件に cap する。
      // mutex占有中のLLM呼び出しは最大6+3回に有界。7件目以降の後方チャンクは
      // 切り捨て（前方優先、対象3000〜5000字≒最大4チャンクに対する余裕）。
      let finalInput = primary;
      if (isHierarchicalInput(text)) {
        const chunkSummaries: string[] = [];
        for (const chunk of chunks.slice(0, MAX_HIERARCHICAL_CHUNKS)) {
          // チャンク要約も SummarySchema＋修復再試行1回で検証する
          const c = await runStage(
            SummarySchema,
            buildChunkSummaryMessages(chunk),
            opts,
          );
          chunkSummaries.push(c.summary);
        }
        const intermediate = buildIntermediateText(chunkSummaries);
        if (intermediate === "") throw new Error(UNKNOWN_MESSAGE);
        finalInput = intermediate;
      }
      // 段階1: 要約 → 段階2: 要点 → 段階3: 背景（順次実行）
      const s1 = await runStage(SummarySchema, buildSummaryMessages(finalInput), opts);
      const summary = s1.summary.slice(0, 800);
      const s2 = await runStage(
        PointsSchema,
        buildPointsMessages(finalInput, summary),
        opts,
      );
      const points = s2.points.map((p) => p.slice(0, 300));
      const s3 = await runStage(
        BackgroundSchema,
        buildBackgroundMessages(finalInput, summary, points),
        opts,
      );
      const merged = OverviewSchema.safeParse({
        summary: s1.summary,
        points: s2.points,
        background: s3.background,
        provenance: s2.provenance,
      });
      if (!merged.success) throw new Error(UNKNOWN_MESSAGE);
      return merged.data;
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
    if (message === FREE_EXHAUSTED_MESSAGE) {
      return NextResponse.json({ message }, { status: 429 });
    }
    if (typeof message === "string" && message.includes("Workers AI binding")) {
      return NextResponse.json({ message: CLOUD_DOWN_MESSAGE }, { status: 502 });
    }
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 502 });
  }
}
