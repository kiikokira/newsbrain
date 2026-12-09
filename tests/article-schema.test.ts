import { describe, it, expect } from "vitest";
import { ArticleSchema } from "../lib/validate";
describe("article excerpt total (optional)", () => {
  it("任意字段なしの旧データも有効", () => {
    const base: Record<string, unknown> = {
      id: "a1", title: "t", savedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), category: "その他", excerpt: ["短い本文"],
    };
    expect(ArticleSchema.safeParse(base).success).toBe(true);
  });
  it("任意総字数つきも有効", () => {
    const base: Record<string, unknown> = {
      id: "a1", title: "t", savedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), category: "その他",
      excerpt: ["短い本文"], excerptTotalChars: 2500,
    };
    const parsed = ArticleSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.excerptTotalChars).toBe(2500);
  });
});
