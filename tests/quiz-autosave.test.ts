// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QuizEssaySchema } from "../lib/schemas";
import {
  QUIZ_SOURCE_LIMIT,
  buildQuizSourceText,
  toQuizRecords,
  fetchAndSaveQuizzes,
  useAnalyze,
} from "../hooks/useAnalyze";
import { db } from "../lib/db";
import { saveArticle } from "../lib/repo/articles";

vi.mock("../lib/repo/articles", () => ({
  saveArticle: vi.fn(),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const overview = {
  summary: "【事実】要約文である。",
  points: ["【事実】要点1", "【背景】要点2", "【推測】要点3"],
  background: "【背景】背景説明である。",
  provenance: ["article", "general", "inferred"] as ("article" | "general" | "inferred")[],
};

const validQuizEssayPayload = {
  questions: [
    {
      kind: "discovery",
      question: "この記事の本質的な問題は何か、根拠とともに述べよ。",
      axes: ["essence", "logic", "evidence"],
      rubricHints: {
        essence: "記事の本質を捉えているか",
        logic: "主張と理由が対応しているか",
        evidence: "記事の具体例を根拠にしているか",
      },
    },
    {
      kind: "analysis",
      question: "この記事の出来事を多角的に分析し、異なる立場の見方を述べよ。",
      axes: ["essence", "multi", "evidence"],
      rubricHints: {
        essence: "中心論点を外していないか",
        multi: "複数視点から検討しているか",
        evidence: "具体的な根拠があるか",
      },
    },
    {
      kind: "proposal",
      question: "この記事の課題に対する解決策を具体的に提案せよ。",
      axes: ["essence", "logic", "evidence", "solution"],
      rubricHints: {
        essence: "課題の本質に対応しているか",
        logic: "提案の筋道が通っているか",
        evidence: "根拠に基づく提案か",
        solution: "実現可能性を検討しているか",
      },
    },
  ],
};

/** Dexieトランザクションを素通しにする（IndexedDBなしでbulkPutモックを使うため）。 */
function mockTransactionPassthrough(): void {
  vi.spyOn(db, "transaction").mockImplementation((async (...args: unknown[]): Promise<unknown> => {
    const fn = args[args.length - 1] as () => Promise<unknown>;
    return await fn();
  }) as never);
}

type AnalyzeHook = ReturnType<typeof useAnalyze>;

interface MountedHook {
  readonly current: AnalyzeHook;
  unmount(): Promise<void>;
}

async function mountAnalyzeHook(): Promise<MountedHook> {
  const ref: { current: AnalyzeHook | null } = { current: null };
  function Probe(): null {
    ref.current = useAnalyze();
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Probe));
  });
  return {
    get current(): AnalyzeHook {
      if (ref.current === null) throw new Error("hook not mounted");
      return ref.current;
    },
    unmount: async (): Promise<void> => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("quiz autosave shape", () => {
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

  it("3000字超でも予算内に収まる", () => {
    expect(
      buildQuizSourceText({
        summary: "a".repeat(2000),
        points: ["b".repeat(2000)],
        background: "c".repeat(2000),
        provenance: ["article"],
      } as never).length,
    ).toBeLessThanOrEqual(3000);
  });

  it("essay 3問のみ保存し旧型を出さない", () => {
    const parsed = QuizEssaySchema.safeParse(validQuizEssayPayload);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const before = Date.now();
    const { quizzes, events } = toQuizRecords("a1", parsed.data, new Date(before));
    expect(quizzes).toHaveLength(3);
    expect(quizzes.every((q) => q.type === "essay")).toBe(true);
    const ids = new Set(quizzes.map((q) => q.id));
    expect(ids.size).toBe(3);
    for (const q of quizzes) {
      expect(q.articleId).toBe("a1");
      expect(q.id.startsWith("quiz-")).toBe(true);
    }
    const kinds = quizzes.map((q) => q.kind).sort();
    expect(kinds).toEqual(["analysis", "discovery", "proposal"]);
    for (const q of quizzes) {
      expect(Array.isArray(q.axes)).toBe(true);
      expect(q.axes!.length).toBeGreaterThanOrEqual(3);
      expect(q.axes!.length).toBeLessThanOrEqual(4);
      expect(typeof q.rubricHints).toBe("object");
    }
    const discovery = quizzes.find((q) => q.kind === "discovery");
    expect(discovery?.axes).toEqual(["essence", "logic", "evidence"]);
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

  it("rejects fake quiz results (no fabrication)", () => {
    expect(QuizEssaySchema.safeParse({}).success).toBe(false);
    expect(
      QuizEssaySchema.safeParse({ questions: [validQuizEssayPayload.questions[0]] }).success,
    ).toBe(false);
    // 旧型(choice/truefalse/short)はessayとして受け付けない
    expect(
      QuizEssaySchema.safeParse({
        questions: [
          { type: "choice", question: "Q", choices: ["A", "B"], answer: "A", explanation: "E" },
          { type: "truefalse", question: "Q", answer: "○", explanation: "E" },
          { type: "short", question: "Q", answer: "A", explanation: "E" },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("fetchAndSaveQuizzes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockTransactionPassthrough();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls /api/analyze/quiz once and bulkPuts quizzes + learnEvents", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(validQuizEssayPayload), { status: 200 }),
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
    for (const q of savedQuizzes as { type: string }[]) {
      expect(q.type).toBe("essay");
    }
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

describe("analyzeAndSave integration (article preservation)", () => {
  let hook: MountedHook;

  beforeEach(async () => {
    vi.restoreAllMocks();
    mockTransactionPassthrough();
    vi.spyOn(db.quizzes, "bulkPut").mockResolvedValue(undefined as never);
    vi.spyOn(db.learnEvents, "bulkPut").mockResolvedValue(undefined as never);
    // 関連提案のfire-and-forgetは空振りにする（IndexedDB実体なし）。
    vi.spyOn(db.articles, "toArray").mockResolvedValue([]);
    vi.mocked(saveArticle).mockResolvedValue({ id: "a-test" } as never);
    hook = await mountAnalyzeHook();
  });

  afterEach(async () => {
    await hook.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function stubOverviewAndQuiz(quizRes: Response): void {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const u = String(url);
        if (u.includes("/api/analyze/overview")) {
          return new Response(JSON.stringify({ ...overview, fromCache: false }), { status: 200 });
        }
        if (u.includes("/api/analyze/quiz")) return quizRes;
        throw new Error(`unexpected fetch: ${u}`);
      }),
    );
  }

  it("quiz-200 → quizCount 3 + article kept", async () => {
    stubOverviewAndQuiz(new Response(JSON.stringify(validQuizEssayPayload), { status: 200 }));
    const quizPut = vi.mocked(db.quizzes.bulkPut);
    const eventPut = vi.mocked(db.learnEvents.bulkPut);

    let result: { articleId: string; quizCount: number } | null = null;
    await act(async () => {
      result = await hook.current.analyzeAndSave({ text: "短いテスト記事本文である。" });
    });

    expect(result).toMatchObject({ articleId: "a-test", quizCount: 3 });
    // 記事保存は残る
    expect(saveArticle).toHaveBeenCalledTimes(1);
    expect(quizPut).toHaveBeenCalledTimes(1);
    expect(eventPut).toHaveBeenCalledTimes(1);
    expect(quizPut.mock.calls[0][0]).toHaveLength(3);
    expect(hook.current.quizError).toBeNull();
    expect(hook.current.error).toBeNull();
    expect(hook.current.busy).toBe(false);
  });

  it("quiz-502 → quizCount 0 + article kept + quiz-specific error", async () => {
    stubOverviewAndQuiz(
      new Response(JSON.stringify({ message: "確認できない" }), { status: 502 }),
    );
    const quizPut = vi.mocked(db.quizzes.bulkPut);
    const eventPut = vi.mocked(db.learnEvents.bulkPut);

    let result: { articleId: string; quizCount: number } | null = null;
    await act(async () => {
      result = await hook.current.analyzeAndSave({ text: "短いテスト記事本文である。" });
    });

    // 記事は残り、問題だけ0件になる
    expect(result).toMatchObject({ articleId: "a-test", quizCount: 0 });
    expect(saveArticle).toHaveBeenCalledTimes(1);
    expect(quizPut).not.toHaveBeenCalled();
    expect(eventPut).not.toHaveBeenCalled();
    // 問題用エラーは記事エラーと分離される
    expect(hook.current.quizError).toBe("記事は保存しましたが、問題の生成に失敗しました");
    expect(hook.current.error).toBeNull();
    expect(hook.current.busy).toBe(false);
  });

  it("same text resaved skips quiz regeneration (no duplication)", async () => {
    const fetchMock = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/api/analyze/overview")) {
        return new Response(JSON.stringify({ ...overview, fromCache: false }), { status: 200 });
      }
      if (u.includes("/api/analyze/quiz")) {
        return new Response(JSON.stringify(validQuizEssayPayload), { status: 200 });
      }
      throw new Error(`unexpected fetch: ${u}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(saveArticle)
      .mockResolvedValueOnce({ id: "a-1" } as never)
      .mockResolvedValueOnce({ id: "a-2" } as never);

    let first: { articleId: string; quizCount: number } | null = null;
    let second: { articleId: string; quizCount: number } | null = null;
    await act(async () => {
      first = await hook.current.analyzeAndSave({ text: "同一本文の再保存テスト。" });
    });
    await act(async () => {
      second = await hook.current.analyzeAndSave({ text: "同一本文の再保存テスト。" });
    });

    expect(first).toMatchObject({ articleId: "a-1", quizCount: 3 });
    // 2回目はfromCacheのため生成を呼ばず重複を作らない
    expect(second).toMatchObject({ articleId: "a-2", quizCount: 0 });
    const quizCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/api/analyze/quiz"),
    );
    expect(quizCalls).toHaveLength(1);
    expect(saveArticle).toHaveBeenCalledTimes(2);
    expect(hook.current.busy).toBe(false);
  });
});
