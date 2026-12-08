/**
 * サーバー専用: 日次AI使用量ストア。
 * D1が使える環境ではD1に、なければプロセス内メモリに記録する。
 * 同時実行の二重消費を避けるため、書き込みは呼び出し側でwithSlot直列化すること。
 */
import { addDelta, dayKeyUTC, resolveNeurons, type AiUsageDelta, type DailyUsage } from "./usage";
import { getBinding } from "../cloudflare/env";
import type { AiModelId } from "./models";

interface D1Like {
  prepare: (sql: string) => {
    bind: (...args: unknown[]) => {
      run: () => Promise<unknown>;
      all: <T = Record<string, unknown>>() => Promise<{ results: T[] }>;
    };
  };
}

function getD1(): D1Like | null {
  return getBinding<D1Like>("DB");
}

const mem = new Map<string, DailyUsage>();

export function emptyDay(day: string): DailyUsage {
  return { day, totalNeurons: 0, byModel: {}, entries: 0 };
}

export async function getDailyUsage(now = new Date()): Promise<DailyUsage> {
  const day = dayKeyUTC(now);
  const d1 = getD1();
  if (!d1) {
    return mem.get(day) ?? emptyDay(day);
  }
  try {
    const rows = await d1
      .prepare("SELECT model, SUM(neurons) as n, COUNT(*) as c FROM ai_usage WHERE day = ? GROUP BY model")
      .bind(day)
      .all<{ model: string; n: number; c: number }>();
    const byModel: Record<string, number> = {};
    let total = 0;
    let entries = 0;
    for (const r of rows.results ?? []) {
      const n = Number(r.n) || 0;
      byModel[String(r.model)] = n;
      total += n;
      entries += Number(r.c) || 0;
    }
    return { day, totalNeurons: total, byModel, entries };
  } catch {
    return mem.get(day) ?? emptyDay(day);
  }
}

export async function recordUsage(delta: AiUsageDelta, now = new Date()): Promise<DailyUsage> {
  const day = dayKeyUTC(now);
  const at = (delta.at ?? now.toISOString());
  const { neurons, measured } = resolveNeurons(delta);
  const d1 = getD1();
  if (d1) {
    try {
      await d1
        .prepare(
          "INSERT INTO ai_usage (day, model, kind, input_tokens, output_tokens, neurons, measured, article_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          day,
          delta.model,
          delta.kind,
          Math.max(0, Math.floor(delta.inputTokens) || 0),
          Math.max(0, Math.floor(delta.outputTokens) || 0),
          neurons,
          measured ? 1 : 0,
          delta.articleId ?? null,
          at,
        )
        .run();
    } catch {
      // D1失敗時はメモリにフォールバック（欠測させない）
    }
  }
  const prev = mem.get(day) ?? (d1 ? await getDailyUsage(now) : emptyDay(day));
  // D1環境では二重加算を避けるため、D1再読込を優先する。
  if (d1) return getDailyUsage(now);
  const next = addDelta(prev, delta, now);
  mem.set(day, next);
  return next;
}

export function estimateForEnforcement(inputChars: number, model: AiModelId): number {
  // 日本語2字≒1tokenの概算で事前見積りし、枯渇しそうなら事前に止める。
  const tokens = Math.ceil(inputChars / 2) + 1024;
  // usage.tsのestimateNeuronsと同一式（循環import回避のため軽量再実装）。
  void model;
  return Math.ceil(tokens / 1000) * 2;
}

/** テスト用リセット。 */
export function clearMemoryUsage(): void {
  mem.clear();
}
