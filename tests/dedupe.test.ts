import { describe, it, expect } from "vitest";
import { buildExcerpts, dedupeKey, hashArticle } from "../lib/cache";

describe("dedupe", () => {
  it("hashes the same article text to the same value", () => {
    expect(hashArticle("同じ記事本文です")).toBe(hashArticle("同じ記事本文です"));
  });

  it("hashes different article text to different values", () => {
    expect(hashArticle("記事Aの本文です")).not.toBe(hashArticle("記事Bの本文です"));
  });

  it("treats whitespace-only differences as the same article", () => {
    expect(hashArticle("あいう  えお")).toBe(hashArticle("あいう えお\n"));
  });

  it("keys dedupe by hash and model", () => {
    const text = "重複防止のための本文です";
    expect(dedupeKey(text, "model-a")).toBe(dedupeKey(text, "model-a"));
    expect(dedupeKey(text, "model-a")).not.toBe(dedupeKey(text, "model-b"));
    expect(dedupeKey(text, "model-a")).not.toBe(dedupeKey(text + "追記", "model-a"));
  });

  it("builds excerpts without keeping the full text", () => {
    const text = "あ".repeat(1200);
    const excerpts = buildExcerpts(text);
    expect(excerpts).toHaveLength(3);
    expect(excerpts.join("")).toHaveLength(1200);
    expect(excerpts.every((e) => e.length <= 500)).toBe(true);
    expect(buildExcerpts("短い本文")).toEqual(["短い本文"]);
  });
});
