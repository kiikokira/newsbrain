/**
 * 記事本文の分割ユーティリティ（クライアント安全: fetch/envなし）。
 * 1500〜2000字/chunk、前方chunk優先、オーバーラップ付き。
 */

export const CHUNK_SIZE = 1500;
export const CHUNK_OVERLAP = 100;
export const MAX_CHUNKS = 3;

/**
 * 階層経路に入る最小の正規化文字数。chunkTextは末尾に小さなtailチャンクを
 * 作りやすい（例: ~1600字で2チャンク）ため、生チャンク数ではなくこの閾値で
 * 高速3-call経路と階層経路を分ける。
 */
export const HIERARCHY_MIN_CHARS = 2000;

/**
 * 階層要約で要約する最大チャンク数（前方優先、超過分は切り捨て）。
 * withSlot(mutex)内でN+3回を順次実行するため、Nをここで有界にする。
 */
export const MAX_HIERARCHICAL_CHUNKS = 6;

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

/**
 * 階層経路を使うか。有効入力（前方優先のprimaryチャンク）が2件以上かつ
 * 正規化文字数がHIERARCHY_MIN_CHARS以上のときのみtrue。生chunks.lengthでは
 * 判定しない（~1600字のtiny-tail2チャンクを高速3-call経路に残すため）。
 * サーバーrouteとクライアント進捗表示で共用し、経路判定を一致させる。
 */
export function isHierarchicalInput(text: string): boolean {
  const normalized = (text ?? "").replace(/\s+/g, " ").trim();
  if (normalized.length < HIERARCHY_MIN_CHARS) return false;
  return pickPrimaryChunks(chunkText(text)).length >= 2;
}
