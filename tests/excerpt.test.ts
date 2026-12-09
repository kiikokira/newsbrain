import { describe, it, expect } from "vitest";
import { buildSentenceExcerpts, isExcerptTruncated } from "../lib/excerpt";

describe("excerpt sentence boundary", () => {
  it("文末まで戻して区切り文途中終わりにしない", () => {
    const head = "あ".repeat(480) + "。";
    const rest = "い".repeat(600) + "。う".repeat(200);
    const ex = buildSentenceExcerpts(head + rest, 500, 3);
    expect(ex[0]?.endsWith("。")).toBe(true);
    expect(ex.join("").length).toBeLessThanOrEqual(1500);
  });
  it("区切りなし長文は硬切り＋…で収める", () => {
    const ex = buildSentenceExcerpts("あ".repeat(1200), 500, 3);
    expect(ex).toHaveLength(3);
    expect(ex.every((e) => e.length <= 501)).toBe(true);
  });
  it("短文はそのまま1件で切断なしを返す", () => {
    expect(buildSentenceExcerpts("短い本文")).toEqual(["短い本文"]);
    expect(isExcerptTruncated("短い本文", ["短い本文"])).toBe(false);
  });
  it("上限超えを検出できる", () => {
    const text = "あ".repeat(400) + "。" + "い".repeat(1300);
    const ex = buildSentenceExcerpts(text, 500, 3);
    expect(isExcerptTruncated(text, ex)).toBe(true);
  });
  it("連結が元文先頭の連続部分と一致する", () => {
    const text = "あ".repeat(480) + "。" + "い".repeat(480) + "。" + "う".repeat(800);
    const ex = buildSentenceExcerpts(text, 500, 3);
    const norm = text.replace(/\s+/g, " ").trim();
    expect(norm.startsWith(ex.join(""))).toBe(true);
  });
  it("正規化前の改行は空白扱いで、。の位置で区切る", () => {
    const text = "あ".repeat(250) + "。\n" + "い".repeat(400);
    const ex = buildSentenceExcerpts(text, 500, 3);
    expect(ex[0]).toBe("あ".repeat(250) + "。");
  });
  it("区切り直後の閉じ括弧は同じ抜粋に含める", () => {
    const text = "あ".repeat(480) + "「引用。」" + "い".repeat(300);
    const ex = buildSentenceExcerpts(text, 500, 3);
    expect(ex[0]?.endsWith("。」")).toBe(true);
    expect(ex[1]?.startsWith("い")).toBe(true);
  });
});
