/**
 * 復習SRS＋厳密採点（クライアント安全: 日付計算と文字列判定のみ）。
 * Ollama通信は含まない。記述採点は `POST /api/analyze/grade`（サーバー）を使う。
 *
 * SRS ladder（既定）: level1=翌日 / level2=3日後 / level3=7日後 / level4以上=30日後。
 * 正解で1段進行、不正解でlevel1（翌日）に戻す。levelは1〜5。
 * 記述の合格点は70点（0〜100）。
 */

export const SRS_MIN_LEVEL = 1;
export const SRS_MAX_LEVEL = 5;

/** level→次回までの日数。level1=1日、2=3日、3=7日、4以上=30日。 */
export const SRS_INTERVAL_DAYS = [1, 3, 7, 30] as const;

/** 記述採点（0〜100）の合格ライン。 */
export const GRADE_PASS_SCORE = 70;

const DAY_MS = 86_400_000;

/** levelを1〜5に丸める。範囲外・非数値は1にする。 */
export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return SRS_MIN_LEVEL;
  const floored = Math.floor(level);
  if (floored < SRS_MIN_LEVEL) return SRS_MIN_LEVEL;
  if (floored > SRS_MAX_LEVEL) return SRS_MAX_LEVEL;
  return floored;
}

/** levelに対応する間隔日数（1/3/7/30）。 */
export function intervalDaysForLevel(level: number): number {
  const clamped = clampLevel(level);
  if (clamped <= 1) return SRS_INTERVAL_DAYS[0];
  if (clamped === 2) return SRS_INTERVAL_DAYS[1];
  if (clamped === 3) return SRS_INTERVAL_DAYS[2];
  return SRS_INTERVAL_DAYS[3];
}

/** 正解で1段進行（上限5）、不正解で1に戻す。 */
export function nextLevel(level: number, correct: boolean): number {
  const clamped = clampLevel(level);
  if (!correct) return SRS_MIN_LEVEL;
  return Math.min(clamped + 1, SRS_MAX_LEVEL);
}

/**
 * 次回復習日時を返す。不正解は一律で翌日、正解は1段進んだ間隔先。
 * `now` は変更しない（新しいDateを返す）。
 */
export function nextReview(now: Date, level: number, correct: boolean): Date {
  const base = now instanceof Date && !Number.isNaN(now.getTime())
    ? now.getTime()
    : Date.now();
  const days = correct
    ? intervalDaysForLevel(nextLevel(level, true))
    : SRS_INTERVAL_DAYS[0];
  return new Date(base + days * DAY_MS);
}

const CIRCLE_VARIANTS = new Set(["○", "〇", "◯", "⭕"]);
const CROSS_VARIANTS = new Set(["×", "✕", "✖", "✗"]);

/** 厳密判定用の正規化: NFKC＋前後空白除去＋内外空白の潰し＋○×ゆれ吸収＋ASCII小文字化。 */
export function normalizeAnswer(value: string): string {
  let s = value.normalize("NFKC").trim().replace(/\s+/g, " ");
  if (CIRCLE_VARIANTS.has(s)) return "○";
  if (CROSS_VARIANTS.has(s)) return "×";
  s = s.toLowerCase();
  return s;
}

/**
 * 4択/○×/穴埋め用の厳密判定。完全一致（正規化後）のみ正解。
 * 空文字の解答は常に不正解。
 */
export function gradeStrict(userAnswer: string, expected: string): boolean {
  if (typeof userAnswer !== "string" || typeof expected !== "string") {
    return false;
  }
  const user = normalizeAnswer(userAnswer);
  const exp = normalizeAnswer(expected);
  if (user === "" || exp === "") return false;
  return user === exp;
}

/** 記述スコアが合格ライン以上か。 */
export function isPassingScore(score: number): boolean {
  return Number.isFinite(score) && score >= GRADE_PASS_SCORE;
}

/**
 * 保留判定。`hold === true` のみ保留（correct値に依存しない）。
 * 旧レコード（hold欠損）・nullは保留ではない。
 */
export function isHoldAttempt(
  attempt: { hold?: boolean; correct?: boolean } | null | undefined,
): boolean {
  return attempt?.hold === true;
}

/**
 * 保留（hold:true）を除外した正答率（0〜100の整数・四捨五入）。
 * 評価対象が0件（空・保留のみ）のときは null。
 */
export function accuracyExcludingHold(
  attempts: { correct: boolean; hold?: boolean }[],
): number | null {
  const scored = attempts.filter((a) => !isHoldAttempt(a));
  if (scored.length === 0) return null;
  const correct = scored.filter((a) => a.correct).length;
  return Math.round((correct / scored.length) * 100);
}

/**
 * 保留時の次回復習日（level不変・翌日据置）。
 * `now` は変更しない（新しいDateを返す）。
 */
export function holdDueAt(now: Date): Date {
  const base =
    now instanceof Date && !Number.isNaN(now.getTime())
      ? now.getTime()
      : Date.now();
  return new Date(base + DAY_MS);
}
