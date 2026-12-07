import { describe, it, expect } from "vitest";
import { chunkText } from "../lib/chunk";
import { OverviewSchema } from "../lib/schemas";
import {
  cacheGet,
  cacheKey,
  cacheSet,
  clearCache,
  hashArticle,
} from "../lib/cache";

const validOverview = {
  summary: "【事実】これは要旨である。",
  points: ["【事実】要点1", "【背景】要点2", "【推測】要点3"],
  background: "【背景】これは背景説明である。",
  provenance: ["article", "general", "inferred"],
};

describe("analyze core", () => {
  it("chunks long text", () =>
    expect(chunkText("あ".repeat(5000)).length).toBeGreaterThan(1));
  it("rejects bad overview", () =>
    expect(OverviewSchema.safeParse({}).success).toBe(false));
  it("accepts a valid overview", () =>
    expect(OverviewSchema.safeParse(validOverview).success).toBe(true));
  it("rejects provenance length mismatch", () =>
    expect(
      OverviewSchema.safeParse({
        ...validOverview,
        provenance: ["article"],
      }).success,
    ).toBe(false));
  it("hashes deterministically", () => {
    expect(hashArticle("abc")).toBe(hashArticle("abc"));
    expect(hashArticle("abc")).not.toBe(hashArticle("abd"));
  });
  it("keys cache by hash, model and version", () => {
    const h = hashArticle("abc");
    expect(cacheKey(h, "m1", "v1")).not.toBe(cacheKey(h, "m2", "v1"));
    expect(cacheKey(h, "m1", "v1")).not.toBe(cacheKey(h, "m1", "v2"));
  });
  it("roundtrips cache entries", () => {
    clearCache();
    const key = cacheKey(hashArticle("abc"), "m", "v");
    expect(cacheGet(key)).toBeNull();
    cacheSet(key, validOverview);
    expect(cacheGet(key)).toEqual(validOverview);
    clearCache();
  });
});

describe("hierarchical", () => {
  it("5000字は3チャンク以上かつチャンク要約ビルダーを持つ", async () => {
    const { chunkText } = await import("../lib/chunk");
    expect(chunkText("あ".repeat(5000)).length).toBeGreaterThanOrEqual(3);
    const prompts = await import("../lib/prompts");
    expect(prompts.PROMPT_VERSION).toBe("overview-v3");
    expect(typeof prompts.buildChunkSummaryMessages).toBe("function");
    const messages = prompts.buildChunkSummaryMessages("あ".repeat(1500));
    expect(messages.length).toBeGreaterThanOrEqual(2);
    expect(messages.map((m) => m.content).join("\n")).toContain("summary");
    const { SummarySchema } = await import("../lib/schemas");
    expect(
      SummarySchema.safeParse({ summary: "【事実】テスト要約。" }).success,
    ).toBe(true);
  });
});
