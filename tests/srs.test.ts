import { describe, it, expect } from "vitest";
import {
  GRADE_PASS_SCORE,
  accuracyExcludingHold,
  holdDueAt,
  intervalDaysForLevel,
  isHoldAttempt,
  nextLevel,
  nextReview,
  gradeStrict,
} from "../lib/srs";

describe("srs", () => {
  it("wrong resets to tomorrow", () => {
    const n = nextReview(new Date("2026-01-01T00:00:00.000Z"), 3, false);
    expect(n.toISOString().slice(0, 10)).toBe("2026-01-02");
  });
  it("correct advances", () => {
    const base = new Date("2026-01-01T00:00:00.000Z");
    const n = nextReview(base, 1, true);
    expect(n.getTime()).toBeGreaterThan(base.getTime());
    // level1正解→3日後 (翌日より先に進む)
    expect(n.toISOString().slice(0, 10)).toBe("2026-01-04");
  });
  it("wrong is always tomorrow regardless of level", () => {
    for (const level of [1, 2, 3, 4, 5]) {
      const n = nextReview(new Date("2026-01-01T00:00:00.000Z"), level, false);
      expect(n.toISOString().slice(0, 10)).toBe("2026-01-02");
    }
  });
  it("correct progresses 1d/3d/7d/30d ladder", () => {
    const base = "2026-01-01T00:00:00.000Z";
    // 現在levelから1段上がった間隔になる
    expect(nextReview(new Date(base), 1, true).toISOString().slice(0, 10)).toBe(
      "2026-01-04",
    );
    expect(nextReview(new Date(base), 2, true).toISOString().slice(0, 10)).toBe(
      "2026-01-08",
    );
    expect(nextReview(new Date(base), 3, true).toISOString().slice(0, 10)).toBe(
      "2026-01-31",
    );
  });
  it("nextLevel caps at 5 and resets on wrong", () => {
    expect(nextLevel(5, true)).toBe(5);
    expect(nextLevel(2, true)).toBe(3);
    expect(nextLevel(4, false)).toBe(1);
    expect(intervalDaysForLevel(1)).toBe(1);
    expect(intervalDaysForLevel(2)).toBe(3);
    expect(intervalDaysForLevel(3)).toBe(7);
    expect(intervalDaysForLevel(4)).toBe(30);
    expect(intervalDaysForLevel(5)).toBe(30);
  });
  it("gradeStrict matches exact answers and normalizes circles/crosses", () => {
    expect(gradeStrict("選択肢A", "選択肢A")).toBe(true);
    expect(gradeStrict(" 選択肢A ", "選択肢A")).toBe(true);
    expect(gradeStrict("○", "〇")).toBe(true);
    expect(gradeStrict("×", "✕")).toBe(true);
    expect(gradeStrict("違う答え", "選択肢A")).toBe(false);
    expect(gradeStrict("", "選択肢A")).toBe(false);
  });
  it("pass threshold is 70", () => {
    expect(GRADE_PASS_SCORE).toBe(70);
  });
  it("保留は正答率に含めない", () => {
    const attempts = [{ correct: true, hold: false }, { correct: false, hold: true }];
    expect(accuracyExcludingHold(attempts)).toBe(100);
  });
  it("保留はSRSを進めない", () => {
    expect(nextLevel(2, false)).toBe(1); // 既存
    // holdは呼び出し側でlevel不変＋翌日据置（helperで担保）
    expect(isHoldAttempt({ correct: false, hold: true })).toBe(true);
    expect(isHoldAttempt({ correct: true, hold: false })).toBe(false);
    expect(isHoldAttempt({ correct: true })).toBe(false);
    expect(
      holdDueAt(new Date("2026-01-01T00:00:00.000Z")).toISOString().slice(0, 10),
    ).toBe("2026-01-02");
  });
  it("保留のみ・空は正答率なし", () => {
    expect(accuracyExcludingHold([])).toBe(null);
    expect(accuracyExcludingHold([{ correct: false, hold: true }])).toBe(null);
    expect(
      accuracyExcludingHold([
        { correct: true },
        { correct: false },
      ]),
    ).toBe(50);
  });
});
