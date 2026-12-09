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

export interface AxisScoreLike {
  axis: string;
  score: number;
}

/**
 * 保留判定（軸名突合版・Task 5 server mapping用）。
 * 旧 `shouldHold`（index比較）は契約凍結のため残し、server側は軸名で突合する。
 * 順序入替・軸集合の不一致（片方にしかない軸）も見逃さずholdする。
 */
export function shouldHoldByAxis(
  draft: AxisScoreLike[],
  synth: AxisScoreLike[],
): boolean {
  const draftByAxis = new Map(draft.map((s) => [s.axis, s.score]));
  const synthByAxis = new Map(synth.map((s) => [s.axis, s.score]));
  const axes = new Set([...draftByAxis.keys(), ...synthByAxis.keys()]);
  for (const axis of axes) {
    const d = draftByAxis.get(axis);
    const s = synthByAxis.get(axis);
    if (d === undefined || s === undefined) return true;
    if (Math.abs(d - s) >= 2) return true;
  }
  return false;
}

export interface EssayGradeResolution {
  total: number;
  max: number;
  pass: boolean;
  hold: boolean;
  holdReason?: string;
}

/** hold時にモデル理由が無い場合の既定文言（点数確定しない旨）。 */
export const ESSAY_HOLD_DEFAULT_REASON =
  "観点別の判定に開きがあり点数を確定できません。考え方のヒントを参考に見直してください。";

/**
 * synth結果にserver側の確定規則を適用する（Task 5 mapping: `shouldHold`→hold、`isPassingEssay`→pass）。
 * total/maxはsynthの内訳から再計算し、軸差≧2・confidence=low・モデル自身のholdのいずれかでholdする。
 */
export function resolveEssayGrade(
  draft: { axisScores: AxisScoreLike[] },
  synth: {
    axisScores: AxisScoreLike[];
    confidence: string;
    hold: boolean;
    holdReason?: string;
  },
  axes: string[],
): EssayGradeResolution {
  const total = totalOf(synth.axisScores);
  const max = maxOf(synth.axisScores.map((s) => s.axis));
  const synthAxes = new Set(synth.axisScores.map((s) => s.axis));
  const coversRequest = axes.every((axis) => synthAxes.has(axis));
  const hold =
    !coversRequest ||
    shouldHoldByAxis(draft.axisScores, synth.axisScores) ||
    synth.confidence === "low" ||
    synth.hold;
  return {
    total,
    max,
    pass: isPassingEssay(total, max),
    hold,
    ...(hold
      ? { holdReason: synth.holdReason ?? ESSAY_HOLD_DEFAULT_REASON }
      : {}),
  };
}
