import { describe, it, expect } from "vitest";
import { buildDueIds, initSession, getCurrentId, advanceAfterAnswer, advanceAfterSkip, isSessionComplete, getProgress } from "../lib/review-session";

describe("review-session", () => {
  it("dueのみを順序維持で抽出する", () => {
    expect(buildDueIds([{ id: "q1", due: true }, { id: "q2", due: false }, { id: "q3", due: true }])).toEqual(["q1", "q3"]);
  });
  it("空は即完了で現在なし・進捗0", () => {
    const s = initSession([]);
    expect(getCurrentId(s)).toBe(null);
    expect(isSessionComplete(s)).toBe(true);
    expect(getProgress(s)).toEqual({ answered: 0, total: 0, current: 0, skippedPending: 0 });
  });
  it("回答で前に進み進捗が増える", () => {
    let s = initSession(["q1", "q2"]);
    expect(getCurrentId(s)).toBe("q1");
    s = advanceAfterAnswer(s, "q1");
    expect(getCurrentId(s)).toBe("q2");
    expect(getProgress(s)).toEqual({ answered: 1, total: 2, current: 2, skippedPending: 0 });
    s = advanceAfterAnswer(s, "q2");
    expect(isSessionComplete(s)).toBe(true);
    expect(getCurrentId(s)).toBe(null);
  });
  it("全スキップ後は同順で2周目に入る", () => {
    let s = initSession(["q1", "q2"]);
    s = advanceAfterSkip(s, "q1");
    s = advanceAfterSkip(s, "q2");
    expect(getCurrentId(s)).toBe("q1");
    s = advanceAfterAnswer(s, "q1");
    expect(getCurrentId(s)).toBe("q2");
  });
  it("2周目のスキップは末尾に回り回答で完了できる", () => {
    let s = initSession(["a", "b"]);
    s = advanceAfterSkip(s, "a");
    s = advanceAfterAnswer(s, "b");
    expect(getCurrentId(s)).toBe("a");
    s = advanceAfterSkip(s, "a");
    expect(getCurrentId(s)).toBe("a");
    s = advanceAfterAnswer(s, "a");
    expect(isSessionComplete(s)).toBe(true);
  });
  it("不一致ID・二重回答は無視して二重計上しない", () => {
    let s = initSession(["q1", "q2"]);
    const before = s;
    s = advanceAfterAnswer(s, "q2");
    expect(getCurrentId(s)).toBe("q1");
    expect(s.answered).toEqual([]);
    s = advanceAfterAnswer(s, "q1");
    s = advanceAfterAnswer(s, "q1");
    expect(s.answered).toEqual(["q1"]);
    expect(before.order).toEqual(["q1", "q2"]);
  });
});
