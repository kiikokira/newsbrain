import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ArticleSchema, CategorySchema, ExportSchema } from "../lib/validate";
import { filterArticles } from "../lib/repo/articles";
import { db, DB_VERSION, DEFAULT_CATEGORIES } from "../lib/db";
import type { Article } from "../lib/validate";
import type { AttemptEntry, EssayKnowledgeEntry, QuizEntry } from "../lib/db";
import {
  attemptPushParams,
  knowledgePushParams,
  mapAttemptRow,
  mapKnowledgeRow,
  mapQuizRow,
  quizPushParams,
} from "../app/api/sync/route";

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

describe("essay DB migration v3", () => {
  it("declares DB_VERSION 3 with essayKnowledge store", () => {
    expect(DB_VERSION).toBe(3);
    expect(db.tables.map((t) => t.name)).toContain("essayKnowledge");
  });

  it("reads old quiz/attempt records without essay columns", () => {
    const oldQuiz: QuizEntry = { id: "q1", articleId: "a1", type: "choice", question: "Q", answer: "A" };
    expect(oldQuiz.kind).toBeUndefined();
    expect(oldQuiz.axes).toBeUndefined();
    expect(oldQuiz.rubricHints).toBeUndefined();
    const oldAttempt: AttemptEntry = { id: "t1", quizId: "q1", articleId: "a1", correct: true, at: "2026-12-09T00:00:00.000Z" };
    expect(oldAttempt.hold).toBeUndefined();
    expect(oldAttempt.total).toBeUndefined();
    expect(oldAttempt.max).toBeUndefined();
    expect(oldAttempt.confidence).toBeUndefined();
    const graded: AttemptEntry = { id: "t2", quizId: "q2", articleId: "a1", correct: false, at: "2026-12-09T00:00:00.000Z", hold: true, total: 5, max: 12, confidence: "low" };
    expect(graded.hold).toBe(true);
  });

  it("0003_essay.sql adds essay columns and essay_knowledge table", () => {
    const sql = readFileSync(new URL("../db/migrations/0003_essay.sql", import.meta.url), "utf8");
    for (const needle of [
      "ALTER TABLE quizzes ADD COLUMN kind TEXT",
      "axes_json",
      "rubric_json",
      "ALTER TABLE attempts ADD COLUMN hold INTEGER DEFAULT 0",
      "total INTEGER",
      "max INTEGER",
      "confidence TEXT",
      "CREATE TABLE",
      "essay_knowledge",
      "fact_vs_inference",
      "user_id TEXT",
    ]) {
      expect(sql).toContain(needle);
    }
  });

  it("sync pull keeps old row shapes and maps essay columns", () => {
    expect(mapQuizRow({ id: "q1", article_id: "a1", type: "choice", question: "Q", choices_json: null, answer: "A" })).toEqual(
      { id: "q1", articleId: "a1", type: "choice", question: "Q", answer: "A" },
    );
    expect(mapQuizRow({ id: "q2", article_id: "a1", type: "essay", question: "Q", choices_json: null, answer: "", kind: "proposal", axes_json: JSON.stringify(["essence", "logic"]), rubric_json: JSON.stringify({ essence: "h" }) })).toEqual(
      { id: "q2", articleId: "a1", type: "essay", question: "Q", answer: "", kind: "proposal", axes: ["essence", "logic"], rubricHints: { essence: "h" } },
    );
    expect(mapAttemptRow({ id: "t1", quiz_id: "q1", article_id: "a1", correct: 1, score: null, reason: null, at: "x" })).toEqual(
      { id: "t1", quizId: "q1", articleId: "a1", correct: true, at: "x" },
    );
    expect(mapAttemptRow({ id: "t2", quiz_id: "q2", article_id: "a1", correct: 0, score: null, reason: null, at: "x", hold: 1, total: 5, max: 12, confidence: "low" })).toEqual(
      { id: "t2", quizId: "q2", articleId: "a1", correct: false, at: "x", hold: true, total: 5, max: 12, confidence: "low" },
    );
  });

  it("sync pull maps essay_knowledge rows", () => {
    const row: EssayKnowledgeEntry = mapKnowledgeRow({
      id: "k1", article_id: "a1",
      themes_json: JSON.stringify(["T"]), problems_json: "[]", causes_json: null, fields_json: null,
      examples_json: JSON.stringify([{ text: "E", provenance: "article" }]),
      solutions_json: JSON.stringify([{ text: "S", merits: "M", demerits: "D" }]),
      transferable_json: null, fact_vs_inference: "fact", updated_at: "u",
    });
    expect(row).toEqual({
      id: "k1", articleId: "a1",
      themes: ["T"], problems: [], causes: [], fields: [],
      examples: [{ text: "E", provenance: "article" }],
      solutions: [{ text: "S", merits: "M", demerits: "D" }],
      transferable: [], factVsInference: "fact", updatedAt: "u",
    });
  });

  it("sync push carries essay columns with user_id", () => {
    const qp = quizPushParams({ id: "q2", articleId: "a1", type: "essay", question: "Q", answer: "", kind: "proposal", axes: ["essence"], rubricHints: { essence: "h" } }, "u1");
    expect(qp[qp.length - 1]).toBe("u1");
    expect(qp).toContain("proposal");
    const ap = attemptPushParams({ id: "t2", quizId: "q2", articleId: "a1", correct: false, at: "x", hold: true, total: 5, max: 12, confidence: "low" }, "u1");
    expect(ap.slice(7, 12)).toEqual([1, 5, 12, "low", "u1"]);
    const kp = knowledgePushParams({ id: "k1", articleId: "a1", themes: ["T"], problems: [], causes: [], fields: [], examples: [{ text: "E", provenance: "article" }], solutions: [], transferable: [], factVsInference: "f", updatedAt: "u" }, "u1");
    expect(kp[0]).toBe("k1");
    expect(kp[kp.length - 1]).toBe("u1");
  });
});
