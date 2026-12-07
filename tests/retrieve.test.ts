import { describe, it, expect } from "vitest";
import {
  countByCategory,
  retrieve,
  todayPicks,
  tokenizeQuery,
} from "../lib/retrieve";
import type { Article } from "../lib/validate";

function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: "a1",
    title: "タイトル",
    savedAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
    category: "その他",
    excerpt: [],
    fav: false,
    memo: "",
    ...overrides,
  } as Article;
}

const LIB: Article[] = [
  makeArticle({
    id: "tech-1",
    title: "半導体 GPU の新工場",
    summary: "半導体の生産を拡大する。",
    category: "AI・テクノロジー",
    savedAt: "2026-12-01T00:00:00.000Z",
  }),
  makeArticle({
    id: "econ-1",
    title: "円安と株価の動向",
    summary: "為替と市場の解説。",
    category: "経済・金融",
    savedAt: "2026-12-05T00:00:00.000Z",
  }),
  makeArticle({
    id: "tech-2",
    title: "半導体 工場の追加投資",
    summary: "半導体への投資が続く。",
    category: "AI・テクノロジー",
    savedAt: "2026-12-07T00:00:00.000Z",
  }),
];

describe("retrieve (keyword/category/recency, no embeddings)", () => {
  it("tokenizes queries into keywords", () => {
    expect(tokenizeQuery("  半導体 工場  ")).toEqual(["半導体", "工場"]);
    expect(tokenizeQuery("半導体 半導体")).toEqual(["半導体"]);
    expect(tokenizeQuery("   ")).toEqual([]);
  });

  it("returns empty for an empty library", () => {
    expect(retrieve([], "半導体")).toEqual([]);
  });

  it("grounds answers in at most 5 article ids", () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      makeArticle({
        id: `m-${i}`,
        title: `半導体ニュース ${i}`,
        savedAt: `2026-12-0${(i % 7) + 1}T00:00:00.000Z`,
      }),
    );
    const ids = retrieve(many, "半導体").map((a) => a.id);
    expect(ids.length).toBeLessThanOrEqual(5);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("respects an explicit limit", () => {
    const many = Array.from({ length: 6 }, (_, i) =>
      makeArticle({ id: `l-${i}`, title: `半導体ニュース ${i}` }),
    );
    expect(retrieve(many, "半導体", 2).map((a) => a.id)).toHaveLength(2);
  });

  it("ranks title keyword matches first", () => {
    const ids = retrieve(LIB, "半導体").map((a) => a.id);
    expect(ids).toContain("tech-1");
    expect(ids).toContain("tech-2");
    expect(ids).not.toContain("econ-1");
  });

  it("prefers newer articles on keyword ties", () => {
    const ids = retrieve(LIB, "半導体").map((a) => a.id);
    expect(ids[0]).toBe("tech-2");
  });

  it("boosts category matches", () => {
    const ids = retrieve(LIB, "経済・金融").map((a) => a.id);
    expect(ids[0]).toBe("econ-1");
  });

  it("returns empty when nothing matches", () => {
    expect(retrieve(LIB, "宇宙エレベーター火星移住")).toEqual([]);
  });

  it("picks at most 3 newest articles for today", () => {
    const picks = todayPicks(LIB, 3).map((a) => a.id);
    expect(picks).toEqual(["tech-2", "econ-1", "tech-1"]);
    expect(todayPicks(LIB, 10)).toHaveLength(3);
  });

  it("counts articles by category", () => {
    expect(countByCategory(LIB)).toEqual([
      { name: "AI・テクノロジー", count: 2 },
      { name: "経済・金融", count: 1 },
    ]);
  });
});
