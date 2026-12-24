import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { ArticleSchema, CategorySchema, ExportSchema } from "../lib/validate";
import { collectArticleDeletionTargets, deleteArticle, filterArticles } from "../lib/repo/articles";
import { db, DB_VERSION, DEFAULT_CATEGORIES } from "../lib/db";
import type { Article } from "../lib/validate";
import type { AttemptEntry, EssayKnowledgeEntry, LearnEvent, QuizEntry } from "../lib/db";
import type { ObjectiveQuiz } from "../lib/schemas";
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

const objectivePayload: ObjectiveQuiz = {
  mode: "choice",
  format: "key_point",
  prompt: "筆者の最も伝えたい主張はどれか。",
  options: [
    { id: "o1", text: "表面的なテーマ" },
    { id: "o2", text: "本質的な主張" },
    { id: "o3", text: "本文にない主張" },
  ],
  answerId: "o2",
  explanation: {
    correct: "本文で本質的な主張として述べられている。",
    wrongChoices: [
      { optionId: "o1", reason: "表面的なテーマにとどまる。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ],
    essayTip: "主張とテーマを区別する。",
    background: "背景知識。",
  },
};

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
  it("declares DB_VERSION 4 with essayKnowledge store", () => {
    expect(DB_VERSION).toBe(4);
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
    expect(ap.slice(7, 13)).toEqual([1, 5, 12, "low", null, "u1"]);
    const kp = knowledgePushParams({ id: "k1", articleId: "a1", themes: ["T"], problems: [], causes: [], fields: [], examples: [{ text: "E", provenance: "article" }], solutions: [], transferable: [], factVsInference: "f", updatedAt: "u" }, "u1");
    expect(kp[0]).toBe("k1");
    expect(kp[kp.length - 1]).toBe("u1");
  });
});

describe("objective quiz persistence v4", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const deletionQuizzes = (): QuizEntry[] => [
    { id: "r1", articleId: "a1", type: "objective", question: "Q", answer: "A" },
    { id: "c1", articleId: "a1", type: "objective", question: "Q", answer: "A", parentQuizId: "r1" },
    { id: "c-other-src", articleId: "a3", type: "objective", question: "Q", answer: "A", parentQuizId: "r1" },
    { id: "r2", articleId: "a2", type: "objective", question: "Q", answer: "A" },
    { id: "c2", articleId: "a1", type: "objective", question: "Q", answer: "A", parentQuizId: "r2" },
    { id: "c3", articleId: "a2", type: "objective", question: "Q", answer: "A", parentQuizId: "r2" },
  ];

  const deletionEvents = (): LearnEvent[] => [
    { id: "learn-r1", articleId: "a1", kind: "quiz", dueAt: "x", level: 1 },
    { id: "learn-r2", articleId: "a2", kind: "quiz", dueAt: "x", level: 1 },
    { id: "learn-c2", articleId: "a1", kind: "quiz", dueAt: "x", level: 1 },
  ];

  it("declares DB_VERSION 4 and keeps existing stores", () => {
    expect(DB_VERSION).toBe(4);
    const names = db.tables.map((t) => t.name);
    for (const expected of [
      "articles",
      "terms",
      "nodes",
      "edges",
      "quizzes",
      "attempts",
      "learnEvents",
      "essayKnowledge",
      "settings",
      "categories",
    ]) {
      expect(names).toContain(expected);
    }
  });

  it("reads legacy records without new fields and keeps objective fields", () => {
    const oldQuiz: QuizEntry = { id: "q-old", articleId: "a1", type: "essay", question: "Q", answer: "A" };
    expect(oldQuiz.format).toBeUndefined();
    expect(oldQuiz.mode).toBeUndefined();
    expect(oldQuiz.skill).toBeUndefined();
    expect(oldQuiz.payload).toBeUndefined();
    expect(oldQuiz.parentQuizId).toBeUndefined();
    expect(oldQuiz.origin).toBeUndefined();

    const oldAttempt: AttemptEntry = { id: "t-old", quizId: "q-old", articleId: "a1", correct: false, at: "2026-12-24T00:00:00.000Z" };
    expect(oldAttempt.rootQuizId).toBeUndefined();

    const objective: QuizEntry = {
      id: "q-obj",
      articleId: "a1",
      type: "objective",
      question: objectivePayload.prompt,
      answer: "本質的な主張",
      format: "key_point",
      mode: "choice",
      skill: "reading",
      payload: objectivePayload,
      parentQuizId: "q-root",
      origin: "transfer",
    };
    expect(objective.payload).toEqual(objectivePayload);
    expect(objective.format).toBe("key_point");

    const childAttempt: AttemptEntry = { ...oldAttempt, id: "t-child", rootQuizId: "q-root" };
    expect(childAttempt.rootQuizId).toBe("q-root");
  });

  it("0004_objective_quizzes.sql adds objective columns and quiz_bank without DROP", () => {
    const sql = readFileSync(new URL("../db/migrations/0004_objective_quizzes.sql", import.meta.url), "utf8");
    for (const needle of [
      "ALTER TABLE quizzes ADD COLUMN format TEXT",
      "ALTER TABLE quizzes ADD COLUMN mode TEXT",
      "ALTER TABLE quizzes ADD COLUMN skill TEXT",
      "ALTER TABLE quizzes ADD COLUMN parent_quiz_id TEXT",
      "ALTER TABLE quizzes ADD COLUMN origin TEXT",
      "ALTER TABLE quizzes ADD COLUMN payload_json TEXT",
      "ALTER TABLE attempts ADD COLUMN root_quiz_id TEXT",
      "quiz_bank",
      "content_key",
      "payload_json",
      "created_at",
    ]) {
      expect(sql).toContain(needle);
    }
    expect(sql).not.toMatch(/DROP\s+TABLE/i);
  });

  it("mapQuizRow keeps old row shapes and maps objective columns only when valid", () => {
    expect(
      mapQuizRow({
        id: "q-old", article_id: "a1", type: "essay", question: "Q", choices_json: null, answer: "A",
        format: null, mode: null, skill: null, parent_quiz_id: null, origin: null, payload_json: null,
      }),
    ).toEqual({ id: "q-old", articleId: "a1", type: "essay", question: "Q", answer: "A" });

    expect(
      mapQuizRow({
        id: "q-blank", article_id: "a1", type: "objective", question: "Q", answer: "A",
        format: "", mode: "", skill: "", parent_quiz_id: "", origin: "", payload_json: "",
      }),
    ).toEqual({ id: "q-blank", articleId: "a1", type: "objective", question: "Q", answer: "A" });

    expect(
      mapQuizRow({
        id: "q-obj", article_id: "a1", type: "objective",
        question: objectivePayload.prompt, choices_json: null, answer: "本質的な主張",
        kind: null, axes_json: null, rubric_json: null,
        format: "key_point", mode: "choice", skill: "reading",
        parent_quiz_id: "q-root", origin: "transfer",
        payload_json: JSON.stringify(objectivePayload),
      }),
    ).toEqual({
      id: "q-obj", articleId: "a1", type: "objective",
      question: objectivePayload.prompt, answer: "本質的な主張",
      format: "key_point", mode: "choice", skill: "reading",
      parentQuizId: "q-root", origin: "transfer",
      payload: objectivePayload,
    });

    const brokenJson = mapQuizRow({
      id: "q-bad", article_id: "a1", type: "objective", question: "Q", answer: "A",
      payload_json: "{broken",
    });
    expect(brokenJson).toEqual({ id: "q-bad", articleId: "a1", type: "objective", question: "Q", answer: "A" });

    const invalidShape = mapQuizRow({
      id: "q-bad2", article_id: "a1", type: "objective", question: "Q", answer: "A",
      payload_json: JSON.stringify({ mode: "choice", format: "key_point" }),
    });
    expect(invalidShape).toEqual({ id: "q-bad2", articleId: "a1", type: "objective", question: "Q", answer: "A" });
  });

  it("mapAttemptRow round-trips rootQuizId only when non-empty", () => {
    expect(
      mapAttemptRow({ id: "t1", quiz_id: "q1", article_id: "a1", correct: 1, score: null, reason: null, at: "x", root_quiz_id: "q-root" }),
    ).toEqual({ id: "t1", quizId: "q1", articleId: "a1", correct: true, at: "x", rootQuizId: "q-root" });
    expect(
      mapAttemptRow({ id: "t2", quiz_id: "q2", article_id: "a1", correct: 0, score: null, reason: null, at: "x", root_quiz_id: "" }),
    ).toEqual({ id: "t2", quizId: "q2", articleId: "a1", correct: false, at: "x" });
  });

  it("sync push carries objective quiz and attempt root columns", () => {
    const qp = quizPushParams(
      {
        id: "q-obj", articleId: "a1", type: "objective", question: "Q", answer: "A",
        format: "key_point", mode: "choice", skill: "reading",
        parentQuizId: "q-root", origin: "transfer", payload: objectivePayload,
      },
      "u1",
    );
    expect(qp.slice(-7)).toEqual([
      "key_point", "choice", "reading", "q-root", "transfer", JSON.stringify(objectivePayload), "u1",
    ]);

    const legacyQp = quizPushParams(
      { id: "q-old", articleId: "a1", type: "essay", question: "Q", answer: "A", kind: "proposal", axes: ["essence"], rubricHints: { essence: "h" } },
      "u1",
    );
    expect(legacyQp.slice(-7)).toEqual([null, null, null, null, null, null, "u1"]);

    const oversizedPayload = { ...objectivePayload, prompt: "x".repeat(100001) };
    const oversizedQp = quizPushParams(
      { id: "q-big", articleId: "a1", type: "objective", question: "Q", answer: "A", payload: oversizedPayload },
      "u1",
    );
    expect(oversizedQp[oversizedQp.length - 2]).toBeNull();

    const ap = attemptPushParams(
      { id: "t-child", quizId: "q-another", articleId: "a3", correct: true, at: "x", confidence: "high", rootQuizId: "q-root" },
      "u1",
    );
    expect(ap.slice(-3)).toEqual(["high", "q-root", "u1"]);

    const legacyAp = attemptPushParams({ id: "t-old", quizId: "q-old", articleId: "a1", correct: false, at: "x" }, "u1");
    expect(legacyAp.slice(-2)).toEqual([null, "u1"]);
  });

  it("collectArticleDeletionTargets selects article roots, their children and sourced children only", () => {
    expect(collectArticleDeletionTargets("a1", deletionQuizzes(), deletionEvents())).toEqual({
      quizIds: ["r1", "c1", "c-other-src", "c2"],
      eventIds: ["learn-r1"],
    });
    expect(collectArticleDeletionTargets("a3", deletionQuizzes(), deletionEvents())).toEqual({
      quizIds: ["c-other-src"],
      eventIds: [],
    });
    expect(collectArticleDeletionTargets("a2", deletionQuizzes(), deletionEvents())).toEqual({
      quizIds: ["r2", "c2", "c3"],
      eventIds: ["learn-r2"],
    });
  });

  it("deleteArticle removes article, terms, target quizzes and root events in one transaction", async () => {
    const transaction = vi.spyOn(db, "transaction").mockImplementation((async (...args: unknown[]): Promise<unknown> => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return await fn();
    }) as never);
    vi.spyOn(db.quizzes, "toArray").mockResolvedValue(deletionQuizzes());
    vi.spyOn(db.learnEvents, "toArray").mockResolvedValue(deletionEvents());
    const articleDelete = vi.spyOn(db.articles, "delete").mockResolvedValue(undefined as never);
    const termDelete = vi.fn(async () => 1);
    const termsWhere = vi.spyOn(db.terms, "where").mockReturnValue({ equals: () => ({ delete: termDelete }) } as never);
    const quizBulkDelete = vi.spyOn(db.quizzes, "bulkDelete").mockResolvedValue(undefined as never);
    const eventBulkDelete = vi.spyOn(db.learnEvents, "bulkDelete").mockResolvedValue(undefined as never);

    await deleteArticle("a1");

    expect(transaction).toHaveBeenCalledTimes(1);
    const [mode, tables] = transaction.mock.calls[0] as unknown as [string, { name: string }[]];
    expect(mode).toBe("rw");
    expect(tables.map((t) => t.name)).toEqual(["articles", "terms", "quizzes", "learnEvents"]);
    expect(articleDelete).toHaveBeenCalledWith("a1");
    expect(termsWhere).toHaveBeenCalledWith("articleId");
    expect(termDelete).toHaveBeenCalledTimes(1);
    expect(quizBulkDelete).toHaveBeenCalledWith(["r1", "c1", "c-other-src", "c2"]);
    expect(eventBulkDelete).toHaveBeenCalledWith(["learn-r1"]);
  });
});
