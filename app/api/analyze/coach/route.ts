/**
 * サーバー専用: 学習状況に基づくコーチ助言（最大3件）。
 * クライアントが集計した学習状況と最大5件の保存記事要約だけを受け取り、
 * Ollamaに助言させる。AI不通時は実績値から作る誠実な誘導文に
 * フォールバックし（記事内容の捏造なし）、偽結果は返さない。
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
  COACH_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildCoachMessages,
} from "../../../../lib/prompts";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const OLLAMA_TIMEOUT_MS = 120_000;
const NUM_PREDICT = 1024;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const CoachDocSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().max(500).default(""),
  summary: z.string().max(2000).default(""),
});

const CoachStatsSchema = z.object({
  total: z.number().int().min(0).max(100000).default(0),
  due: z.number().int().min(0).max(100000).default(0),
  accuracy: z.number().min(0).max(100).nullable().default(null),
  weak: z
    .array(z.object({ title: z.string().max(500), rate: z.number() }))
    .max(5)
    .default([]),
});

const CoachSchema = z.object({
  suggestions: z.array(z.string().trim().min(1).max(500)).min(1).max(3),
});

type CoachDoc = z.infer<typeof CoachDocSchema>;
type CoachStats = z.infer<typeof CoachStatsSchema>;

interface CoachCacheEntry {
  value: { suggestions: string[] };
  expiresAt: number;
}

const coachCache = new Map<string, CoachCacheEntry>();

function hashText(text: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h1 ^= text.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(16);
}

function cacheKeyFor(stats: CoachStats, docs: CoachDoc[], model: string): string {
  return `${COACH_PROMPT_VERSION}:${model}:${hashText(
    `${stats.total}/${stats.due}/${stats.accuracy}\n---\n${docs.map((d) => d.id).join(",")}`,
  )}`;
}

function cacheGetCoach(key: string): CoachCacheEntry["value"] | null {
  const entry = coachCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    coachCache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSetCoach(key: string, value: CoachCacheEntry["value"]): void {
  if (coachCache.size > 200) coachCache.clear();
  coachCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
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

/**
 * AI不通時の誠実なフォールバック。実績値からの誘導文だけで構成し、
 * 記事内容の捏造や外部情報のふりはしない。常に1〜3件。
 */
export function fallbackSuggestions(
  stats: CoachStats,
  recentTitles: string[] = [],
): string[] {
  const out: string[] = [];
  if (stats.total === 0) {
    out.push(
      "まずは分析画面で気になるニュースを1件取り込み、要約と要点を読んでみましょう。",
    );
    out.push(
      "保存した記事から理解度問題を作り、復習画面で解くと記憶に定着します。",
    );
    return out;
  }
  if (stats.due > 0) {
    out.push(
      `復習のタイミングのカードが${stats.due}件あります。復習画面で今日の分を解きましょう。`,
    );
  }
  if (stats.accuracy !== null && stats.accuracy < 70) {
    out.push(
      `最近の正答率は${Math.round(stats.accuracy)}%です。間違えた問題の記事要約を読み返してから再挑戦しましょう。`,
    );
  }
  const weak = stats.weak[0];
  if (weak) {
    out.push(
      `「${weak.title.slice(0, 60)}」の正答率が低めです。関連記事をマップでたどって背景を固めましょう。`,
    );
  }
  const recent = recentTitles.find((t) => t.trim() !== "");
  if (out.length < 3 && recent) {
    out.push(
      `最新の「${recent.slice(0, 60)}」から今日の1問を復習画面で解いてみましょう。`,
    );
  }
  if (out.length === 0) {
    out.push(
      "学習は順調です。今日の新着記事を1件分析して知識マップを広げましょう。",
    );
  }
  return out.slice(0, 3);
}

function buildStatsText(stats: CoachStats, docs: CoachDoc[]): string {
  const lines = [
    `保存記事数: ${stats.total}件`,
    `未復習カード: ${stats.due}件`,
    `正答率: ${stats.accuracy === null ? "記録なし" : `${Math.round(stats.accuracy)}%`}`,
  ];
  if (stats.weak.length > 0) {
    lines.push(
      `苦手: ${stats.weak.map((w) => `${w.title.slice(0, 40)}(${Math.round(w.rate)}%)`).join("、")}`,
    );
  }
  return lines.join("\n");
}

function buildContext(docs: CoachDoc[]): string {
  if (docs.length === 0) return "（保存記事なし）";
  return docs
    .map(
      (d, i) =>
        `【記事${i + 1} id=${d.id}】${d.title}\n${d.summary || "（要約なし）"}`,
    )
    .join("\n\n")
    .slice(0, 4000);
}

export async function POST(request: Request) {
  let body: {
    stats?: unknown;
    docs?: unknown;
    recentTitles?: unknown;
    model?: unknown;
    baseUrl?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  const statsParsed = CoachStatsSchema.safeParse(body.stats ?? {});
  const stats: CoachStats = statsParsed.success
    ? statsParsed.data
    : { total: 0, due: 0, accuracy: null, weak: [] };

  const rawDocs = Array.isArray(body.docs) ? body.docs : [];
  const docs: CoachDoc[] = [];
  for (const raw of rawDocs.slice(0, 5)) {
    const parsed = CoachDocSchema.safeParse(raw);
    if (parsed.success) docs.push(parsed.data);
  }
  const recentTitles = Array.isArray(body.recentTitles)
    ? (body.recentTitles as unknown[])
        .filter((t): t is string => typeof t === "string")
        .slice(0, 5)
    : docs.map((d) => d.title);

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

  const key = cacheKeyFor(stats, docs, model);
  const cached = cacheGetCoach(key);
  if (cached)
    return NextResponse.json({ ...cached, fallback: false, fromCache: true });

  const messages = buildCoachMessages(
    buildStatsText(stats, docs),
    buildContext(docs),
  );

  async function chatOnce(
    extra: { role: string; content: string }[],
  ): Promise<string[]> {
    const text = await chatAndRecord([...messages, ...extra], {
      model,
      contextLen: env.contextLen,
      maxTokens: NUM_PREDICT,
      signal: request.signal,
      kind: "coach",
    });
    const parsed = CoachSchema.parse(extractJson(text));
    return parsed.suggestions.map((s) => s.slice(0, 300));
  }

  try {
    const suggestions = await withSlot(async (): Promise<string[]> => {
      try {
        return await chatOnce([]);
      } catch {
        return await chatOnce([
          { role: "user", content: STAGE_RETRY_SUFFIX },
        ]);
      }
    });
    const value = { suggestions };
    cacheSetCoach(key, value);
    return NextResponse.json({ ...value, fallback: false, fromCache: false });
  } catch (e) {
    if (e instanceof OllamaChatError) {
      // AI不通でも実績値ベースの誘導は返せる（捏造なし）。
      // モデル未導入・停止の区別は呼び出し側で付けられるよう message を添える。
      const message =
        e.code === "NO_MODEL" ? NO_MODEL_MESSAGE : OLLAMA_DOWN_MESSAGE;
      return NextResponse.json({
        suggestions: fallbackSuggestions(stats, recentTitles),
        fallback: true,
        message,
      });
    }
    return NextResponse.json({
      suggestions: fallbackSuggestions(stats, recentTitles),
      fallback: true,
      message: UNKNOWN_MESSAGE,
    });
  }
}
