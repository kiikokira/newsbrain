/**
 * 記事本文の分割ユーティリティ（クライアント安全: fetch/envなし）。
 * 1500〜2000字/chunk、前方chunk優先、オーバーラップ付き。
 */

export const CHUNK_SIZE = 1500;
export const CHUNK_OVERLAP = 100;
export const MAX_CHUNKS = 3;

/** テキストを1500字単位（末尾100字オーバーラップ）で分割する。空入力は[]。 */
export function chunkText(text: string): string[] {
  const normalized = (text ?? "").replace(/\s+/g, " ").trim();
  if (normalized === "") return [];
  if (normalized.length <= CHUNK_SIZE) return [normalized];
  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    const end = Math.min(start + CHUNK_SIZE, normalized.length);
    chunks.push(normalized.slice(start, end));
    if (end >= normalized.length) break;
    start = end - CHUNK_OVERLAP;
  }
  return chunks;
}

/**
 * 前方chunk優先で最大max件だけ使う。
 * 要約→要点→背景の全段階が同じ先頭文脈を読むため、先頭から切り出す。
 */
export function pickPrimaryChunks(chunks: string[], max: number = MAX_CHUNKS): string[] {
  return chunks.slice(0, Math.max(1, max));
}
