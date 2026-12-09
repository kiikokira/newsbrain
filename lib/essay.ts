/**
 * Essay純粋部（クライアント安全: fetch/envなし）。
 * kind→axes既定割付・記事抜粋の圧縮・採点集計（合計／満点／合否／保留判定）。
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

/** 観点別素点の合計を返す。 */
export function totalOf(scores: { score: number }[]): number {
  return scores.reduce((sum, s) => sum + s.score, 0);
}

/** 満点を返す（観点数×4）。 */
export function maxOf(axes: string[]): number {
  return axes.length * 4;
}

/** 合格判定（平均2.0相当: max>0 かつ total/max>=0.5）。 */
export function isPassingEssay(total: number, max: number): boolean {
  return max > 0 && total / max >= 0.5;
}

/** 保留判定（draftとsynthで軸差≧2が1件でもあればtrue）。 */
export function shouldHold(draft: number[], synth: number[]): boolean {
  return draft.some((d, i) => Math.abs(d - (synth[i] ?? d)) >= 2);
}
