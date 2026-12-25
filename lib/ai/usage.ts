/**
 * AI使用量ガード（サーバー・クライアント共用できる純粋ロジック）。
 * Cloudflare D1が正本になるまでの暫定として、サーバーはメモリ＋D1、
 * クライアントは表示専用（/api/ai/usage経由）にする。
 * 実測usageが取れれば実測、取れなければ推定と明示する。
 */

import { getModelMeta, type AiModelId } from "./models";

export const DAILY_FREE_NEURONS = 10_000;
/** JST 09:00 = UTC 00:00 リセット。 */
export const WARN_RATIO = 0.2;
export const STRONG_WARN_RATIO = 0.1;

export interface AiUsageDelta {
  model: AiModelId;
  inputTokens: number;
  outputTokens: number;
  /** 実測Neurons（Workers AIのusageから取得できた場合）。 */
  neurons?: number;
  /** 実測かどうか。falseなら推定。 */
  measured: boolean;
  articleId?: string;
  kind: "analyze" | "quiz" | "grade" | "knowledge" | "relations" | "ask" | "coach" | "terms" | "impacts" | "outlook" | "feedback";
  at?: string;
}

export interface DailyUsage {
  /** UTC日付 YYYY-MM-DD（リセット境界）。 */
  day: string;
  totalNeurons: number;
  byModel: Record<string, number>;
  entries: number;
}

/** UTC日付キーを返す（JST 09:00境界＝UTC 00:00なのでUTC日でよい）。 */
export function dayKeyUTC(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function clampNonNegative(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 実測がなければモデル単価から推定する。推定であることは呼び出し側で表示する。 */
export function estimateNeurons(
  model: AiModelId,
  inputTokens: number,
  outputTokens: number,
): number {
  const meta = getModelMeta(model);
  const totalTokens = clampNonNegative(inputTokens) + clampNonNegative(outputTokens);
  return Math.ceil((totalTokens / 1000) * meta.estimatedNeuronsPer1kTokens);
}

export function resolveNeurons(delta: AiUsageDelta): { neurons: number; measured: boolean } {
  if (delta.measured && Number.isFinite(delta.neurons) && (delta.neurons ?? 0) >= 0) {
    return { neurons: Math.ceil(delta.neurons as number), measured: true };
  }
  return {
    neurons: estimateNeurons(delta.model, delta.inputTokens, delta.outputTokens),
    measured: false,
  };
}

export type UsageLevel = "ok" | "warn" | "strong-warn" | "exhausted";

export function usageLevel(totalNeurons: number, limit: number = DAILY_FREE_NEURONS): UsageLevel {
  const remaining = limit - totalNeurons;
  if (remaining <= 0) return "exhausted";
  const ratio = remaining / limit;
  if (ratio <= STRONG_WARN_RATIO) return "strong-warn";
  if (ratio <= WARN_RATIO) return "warn";
  return "ok";
}

export function canRunAI(totalNeurons: number, limit: number = DAILY_FREE_NEURONS): boolean {
  return usageLevel(totalNeurons, limit) !== "exhausted";
}

/** 日次集計に1件加算する（サーバー側のD1書き込み前の純粋計算用）。 */
export function addDelta(prev: DailyUsage, delta: AiUsageDelta, now = new Date()): DailyUsage {
  const day = dayKeyUTC(now);
  const base: DailyUsage =
    prev.day === day ? prev : { day, totalNeurons: 0, byModel: {}, entries: 0 };
  const { neurons } = resolveNeurons(delta);
  return {
    day: base.day,
    totalNeurons: base.totalNeurons + neurons,
    byModel: {
      ...base.byModel,
      [delta.model]: (base.byModel[delta.model] ?? 0) + neurons,
    },
    entries: base.entries + 1,
  };
}
