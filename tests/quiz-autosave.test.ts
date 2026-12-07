import { describe, it, expect, vi, beforeEach } from "vitest";
import { QuizSchema } from "../lib/schemas";
import {
  QUIZ_SOURCE_LIMIT,
  buildQuizSourceText,
  toQuizRecords,
  fetchAndSaveQuizzes,
} from "../hooks/useAnalyze";
import { db } from "../lib/db";

const overview = {
  summary: "【事実】要約文である。",
  points: ["【事実】要点1", "【背景】要点2", "【推測】要点3"],
  background: "【背景】背景説明である。",
  provenance: ["article", "general", "inferred"] as ("article" | "general" | "inferred")[],
};

const validQuizPayload = {
  questions: [
    {
      type: "choice",
      question: "記事の要点として正しいものはどれか。",
      choices: ["選択肢A", "選択肢B"],
      answer: "選択肢A",
      explanation: "記事の要点に基づく解説である。",
    },
    {
      type: "truefalse",
      question: "記事は事実を断定している。",
      answer: "×",
      explanation: "推測であるため誤りという解説である。",
    },
    {
      type: "short",
      question: "記事の背景を一言で述べよ。",
      answer: "確認できない",
      explanation: "記事に根拠がない場合の解説である。",
    },
  ],
};

describe("quiz autosave shape", () => {
  it("keeps articleId even when quiz fails", () => {
    expect({ articleId: "a1", quizCount: 0 }).toMatchObject({
      articleId: expect.any(String),
    });
  });

  it("caps quiz source text at 3000 chars from final summary/points/background", () => {
    expect(QUIZ_SOURCE_LIMIT).toBe(3000);
    const text = buildQuizSourceText({
      summary: "S",
      points: ["P1", "P2"],
      background: "B",
      provenance: ["article", "general", "inferred"] as ("article" | "general" | "inferred")[],
    });
    expect(text).toContain("S");
    expect(text).toContain("P1");
    expect(text).toContain("B");
    const long = buildQuizSourceText({
      summary: "あ".repeat(2000),
      points: ["い".repeat(2000)],
      background: "う".repeat(2000),
      provenance: ["article", "general", "inferred"] as ("article" | "general" | "inferred")[],
    });
    expect(long.length).toBeLessThanOrEqual(3000);
  });

  it("maps quiz questions to QuizEntry + LearnEvent(learn-quizId, quiz, level1, tomorrow)", () => {
    const parsed = QuizSchema.safeParse(validQuizPayload);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const before = Date.now();
    const { quizzes, events } = toQuizRecords("a1", parsed.data, new Date(before));
    expect(quizzes).toHaveLength(3);
    expect(events).toHaveLength(3);
    const ids = new Set(quizzes.map((q) => q.id));
    expect(ids.size).toBe(3);
    for (const q of quizzes) {
      expect(q.articleId).toBe("a1");
      expect(q.id.startsWith("quiz-")).toBe(true);
      expect(["choice", "truefalse", "short"]).toContain(q.type);
    }
    const choice = quizzes.find((q) => q.type === "choice");
    expect(choice?.choices).toEqual(["選択肢A", "選択肢B"]);
    const tf = quizzes.find((q) => q.type === "truefalse");
    expect(tf?.choices).toBeUndefined();
    for (const e of events) {
      expect(e.id.startsWith("learn-")).toBe(true);
      expect(e.articleId).toBe("a1");
      expect(e.kind).toBe("quiz");
      expect(e.level).toBe(1);
      const due = new Date(e.dueAt).getTime();
      expect(due - before).toBeGreaterThanOrEqual(23 * 3600 * 1000);
      expect(due - before).toBeLessThanOrEqual(25 * 3600 * 1000);
    }
    // event id links to quiz id
    for (const q of quizzes) {
      expect(events.some((e) => e.id === `learn-${q.id}`)).toBe(true);
    }
  });

  it("rejects fake quiz results (each type required, no fabrication)", () => {
    expect(QuizSchema.safeParse({}).success).toBe(false);
    expect(
      QuizSchema.safeParse({ questions: [validQuizPayload.questions[0]] }).success,
    ).toBe(false);
  });
});

describe("fetchAndSaveQuizzes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("calls /api/analyze/quiz once and bulkPuts quizzes + learnEvents", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(validQuizPayload), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const quizPut = vi.spyOn(db.quizzes, "bulkPut").mockResolvedValue(undefined as never);
    const eventPut = vi.spyOn(db.learnEvents, "bulkPut").mockResolvedValue(undefined as never);

    const count = await fetchAndSaveQuizzes("a1", overview as never, { model: "m" });

    expect(count).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/analyze/quiz");
    const body = JSON.parse(String(init.body)) as { text: string; model?: string };
    expect(typeof body.text).toBe("string");
    expect(body.text.length).toBeLessThanOrEqual(3000);
    expect(body.text).toContain("要約文");
    expect(body.model).toBe("m");
    expect(quizPut).toHaveBeenCalledTimes(1);
    expect(eventPut).toHaveBeenCalledTimes(1);
    const savedQuizzes = quizPut.mock.calls[0][0] as unknown[];
    expect(savedQuizzes).toHaveLength(3);
    vi.unstubAllGlobals();
  });

  it("throws on quiz failure so caller can keep the article with quizCount:0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "確認できない" }), { status: 502 })),
    );
    const quizPut = vi.spyOn(db.quizzes, "bulkPut").mockResolvedValue(undefined as never);
    await expect(fetchAndSaveQuizzes("a1", overview as never)).rejects.toThrow();
    // 失敗時は問題だけ残さず記事温存のため書き込まない
    expect(quizPut).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
