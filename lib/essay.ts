/**
 * Essay純粋部（クライアント安全: fetch/envなし）。
 * Task 1の範囲はkind→axes既定割付と記事抜粋の圧縮のみ。
 * 合計・満点・合否・保留判定はTask 2で追加する。
 */
import type { EssayAxis, EssayKind } from "./schemas";

const AXES_BY_KIND: Record<EssayKind, EssayAxis[]> = {
  discovery: ["essence", "logic", "evidence"],
  analysis: ["essence", "multi", "evidence"],
  proposal: ["essence", "logic", "evidence", "solution"],
};

/** 問題種別ごとの既定採点観点を返す（originalityは加点用にhintsのみで使う）。 */
export function axesForKind(kind: EssayKind): EssayAxis[] {
  return [...AXES_BY_KIND[kind]];
}

/** 記事抜粋を指定字数以内に圧縮する（前方優先・前後空白除去）。 */
export function compressExcerpt(text: string, limit = 800): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  return trimmed.slice(0, limit).trimEnd();
}
