/**
 * 分析結果のインメモリキャッシュ（サーバー専用想定だがfetch/envなし）。
 * キー: 記事ハッシュ＋モデル＋promptVersion、TTL 24h。
 */
import { createHash } from "node:crypto";

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface Entry {
  value: unknown;
  expiresAt: number;
}

const store = new Map<string, Entry>();

/** 記事本文の正規化sha256ハッシュ（Task 7の重複防止でも再利用する）。 */
export function hashArticle(text: string): string {
  const normalized = (text ?? "").replace(/\s+/g, " ").trim();
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

/** キャッシュキー: hash＋model＋promptVersion。 */
export function cacheKey(hash: string, model: string, version: string): string {
  return `${hash}:${model}:${version}`;
}

export function cacheGet<T>(key: string): T | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  return entry.value as T;
}

export function cacheSet(key: string, value: unknown, ttlMs: number = CACHE_TTL_MS): void {
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/** テスト用に全件破棄する。 */
export function clearCache(): void {
  store.clear();
}
