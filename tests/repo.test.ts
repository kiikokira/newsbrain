import { describe, it, expect } from "vitest";
import { ArticleSchema, CategorySchema, ExportSchema } from "../lib/validate";
import { filterArticles } from "../lib/repo/articles";
import { db, DEFAULT_CATEGORIES } from "../lib/db";
import type { Article } from "../lib/validate";

const baseArticle = {
  id: "a1",
  title: "半導体のニュース",
  savedAt: "2026-12-07T00:00:00.000Z",
  updatedAt: "2026-12-07T00:00:00.000Z",
  category: "AI・テクノロジー",
  excerpt: ["抜粋1"],
  fav: false,
  memo: "",
};

function makeArticle(overrides: Partial<Article> = {}): Article {
  return { ...baseArticle, ...overrides } as Article;
}

describe("repo", () => {
  it("requires title and savedAt", () => {
    expect(ArticleSchema.safeParse({ title: "x" }).success).toBe(false);
    expect(ArticleSchema.safeParse({}).success).toBe(false);
    expect(
      ArticleSchema.safeParse({ ...baseArticle, title: "  " }).success,
    ).toBe(false);
    expect(ArticleSchema.safeParse(baseArticle).success).toBe(true);
  });

  it("rejects oversized excerpts (no full-text persistence)", () => {
    // 抜粋は500字×3件まで。全文は保存しない。
    expect(
      ArticleSchema.safeParse({
        ...baseArticle,
        excerpt: ["あ".repeat(501)],
      }).success,
    ).toBe(false);
    expect(
      ArticleSchema.safeParse({
        ...baseArticle,
        excerpt: ["1", "2", "3", "4"],
      }).success,
    ).toBe(false);
  });

  it("strips full-text fields on parse (excerpt + summary only)", () => {
    const parsed = ArticleSchema.safeParse({
      ...baseArticle,
      body: "全文は残さない",
      fullText: "全文は残さない",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect("body" in parsed.data).toBe(false);
      expect("fullText" in parsed.data).toBe(false);
    }
  });

  it("export roundtrip keeps fav", () => {
    const payload = {
      version: 1 as const,
      exportedAt: "2026-12-07T00:00:00.000Z",
      articles: [makeArticle({ fav: true }), makeArticle({ id: "a2", fav: false })],
      categories: [{ name: "AI・テクノロジー" }],
    };
    const json = JSON.stringify(payload);
    const parsed = ExportSchema.safeParse(JSON.parse(json));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.articles.find((a) => a.id === "a1")?.fav).toBe(true);
      expect(parsed.data.articles.find((a) => a.id === "a2")?.fav).toBe(false);
    }
  });

  it("rejects invalid import payloads", () => {
    expect(ExportSchema.safeParse({}).success).toBe(false);
    expect(
      ExportSchema.safeParse({
        version: 1,
        exportedAt: "2026-12-07T00:00:00.000Z",
        articles: [{ title: "x" }],
        categories: [],
      }).success,
    ).toBe(false);
    expect(CategorySchema.safeParse({ name: "  " }).success).toBe(false);
  });

  it("filters by query, category and fav with date sort", () => {
    const articles = [
      makeArticle({ id: "1", title: "半導体 GPU", savedAt: "2026-12-01T00:00:00.000Z", category: "AI・テクノロジー", fav: true }),
      makeArticle({ id: "2", title: "円安 株", savedAt: "2026-12-05T00:00:00.000Z", category: "経済・金融", fav: false }),
      makeArticle({ id: "3", title: "半導体 工場", savedAt: "2026-12-07T00:00:00.000Z", category: "AI・テクノロジー", fav: false }),
    ];
    expect(filterArticles(articles, { q: "半導体" }).map((a) => a.id)).toEqual(["3", "1"]);
    expect(filterArticles(articles, { category: "経済・金融" }).map((a) => a.id)).toEqual(["2"]);
    expect(filterArticles(articles, { fav: true }).map((a) => a.id)).toEqual(["1"]);
    expect(filterArticles(articles, { sort: "oldest" }).map((a) => a.id)).toEqual(["1", "2", "3"]);
    expect(filterArticles(articles, { q: "半導体", fav: true }).map((a) => a.id)).toEqual(["1"]);
  });

  it("declares the newsbrain stores with 8 default categories", () => {
    expect(DEFAULT_CATEGORIES).toHaveLength(8);
    expect(DEFAULT_CATEGORIES).toContain("その他");
    const names = db.tables.map((t) => t.name).sort();
    for (const expected of ["articles", "terms", "nodes", "edges", "quizzes", "attempts", "learnEvents", "settings", "categories"]) {
      expect(names).toContain(expected);
    }
    db.close();
  });
});
