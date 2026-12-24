// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { ObjectiveQuizSetSchema, type ObjectiveQuizSet } from "../lib/schemas";
import { skillForFormat } from "../lib/objective-quiz";
import { formatCorrectAnswer } from "../lib/objective-grading";
import {
  QUIZ_SOURCE_LIMIT,
  buildQuizSourceText,
  toQuizRecords,
  fetchAndSaveQuizzes,
  useAnalyze,
} from "../hooks/useAnalyze";
import {
  QUIZ_SOURCE_LIMIT as SOURCE_LIMIT,
  buildQuizSourceText as buildSourceText,
} from "../lib/quiz-source";
import { db, type LearnEvent, type QuizEntry } from "../lib/db";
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

// Task 1 の正常fixture: key_point / cause_order / perspectives / data_reading / solution_compare
// （形式重複なし、スキルは reading/structure/multi/data/solution の5種）。
type Draft = Record<string, unknown>;

const choiceQuestion = (format = "key_point"): Draft => ({
  mode: "choice",
  format,
  prompt: "筆者の最も伝えたい主張はどれか。",
  material: "本文の補足",
  options: [
    { id: "o1", text: "表面的なテーマ" },
    { id: "o2", text: "筆者の本質的な主張" },
    { id: "o3", text: "本文にない主張" },
  ],
  answerId: "o2",
  explanation: {
    correct: "本文で本質的な主張として述べられている。",
    wrongChoices: [
      { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ],
    essayTip: "主張とテーマを区別する。",
    background: "背景知識。",
  },
});

const dataReadingQuestion = (): Draft => ({
  mode: "choice",
  format: "data_reading",
  prompt: "資料から確実に言えることはどれか。",
  material: "売上は1000億円、前年比20%だった。",
  options: [
    { id: "o1", text: "売上は1000億円だった。" },
    { id: "o2", text: "前年比20%で増加した。" },
    { id: "o3", text: "来年も20%増加する。" },
  ],
  answerId: "o1",
  explanation: {
    correct: "資料に売上1000億円と記載されている。",
    wrongChoices: [
      { optionId: "o2", reason: "前年比20%は増加率ではなく別の比較である。" },
      { optionId: "o3", reason: "来年の予測は資料にない。" },
    ],
    essayTip: "資料の記述と推測を区別する。",
    background: "背景知識。",
  },
});

const orderQuestion = (): Draft => ({
  mode: "order",
  format: "cause_order",
  prompt: "原因から結果まで正しい順に並べよ。",
  items: [
    { id: "i1", text: "原因" },
    { id: "i2", text: "発生過程" },
    { id: "i3", text: "結果" },
  ],
  answerOrder: ["i1", "i2", "i3"],
  explanation: {
    correct: "原因→発生過程→結果の順である。",
    pitfalls: ["結果を原因と取り違えない。"],
    essayTip: "因果の順序を追う。",
    background: "背景知識。",
  },
});

const matchQuestion = (): Draft => ({
  mode: "match",
  format: "perspectives",
  prompt: "立場と当てはまる考え方を対応させよ。",
  lefts: [
    { id: "l1", text: "政府" },
    { id: "l2", text: "企業" },
    { id: "l3", text: "住民" },
  ],
  rights: [
    { id: "r1", text: "規制で安全を確保したい" },
    { id: "r2", text: "収益と評判の両立を図りたい" },
    { id: "r3", text: "生活環境への影響が心配だ" },
  ],
  answer: { l1: "r1", l2: "r2", l3: "r3" },
  explanation: {
    correct: "各立場の関心に沿って対応する。",
    essayTip: "立場ごとの利害を整理する。",
    background: "背景知識。",
  },
});

const validObjectiveQuizSet = {
  questions: [
    choiceQuestion("key_point"),
    orderQuestion(),
    matchQuestion(),
    dataReadingQuestion(),
    choiceQuestion("solution_compare"),
  ],
};

const objectiveSet: ObjectiveQuizSet = ObjectiveQuizSetSchema.parse(validObjectiveQuizSet);

/** /api/analyze/quiz の実レスポンス形（questions + fromCache）。 */
function quizResponse(fromCache = false): Response {
  return new Response(
    JSON.stringify({ questions: objectiveSet.questions, fromCache }),
    { status: 200 },
  );
}

/** Dexieトランザクションを素通しにする（IndexedDBなしでbulkPutモックを使うため）。 */
function mockTransactionPassthrough(): void {
  vi.spyOn(db, "transaction").mockImplementation((async (...args: unknown[]): Promise<unknown> => {
    const fn = args[args.length - 1] as () => Promise<unknown>;
    return await fn();
  }) as never);
}

function makeObjectiveRoot(
  id: string,
  articleId: string,
  index: number,
  extra: Partial<QuizEntry> = {},
): QuizEntry {
  const q = objectiveSet.questions[index % objectiveSet.questions.length];
  return {
    id,
    articleId,
    type: "objective",
    question: q.prompt,
    answer: formatCorrectAnswer(q),
    format: q.format,
    mode: q.mode,
    skill: skillForFormat(q.format),
    payload: q,
    ...extra,
  };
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

describe("quiz source text", () => {
  it("lib/quiz-source の定数と関数を再exportする", () => {
    expect(SOURCE_LIMIT).toBe(4000);
    expect(QUIZ_SOURCE_LIMIT).toBe(4000);
    expect(buildQuizSourceText).toBe(buildSourceText);
  });

  it("抜粋を先頭に、要約・要点・背景を含めて4000字以内にする", () => {
    const text = buildQuizSourceText(
      {
        summary: "要約S",
        points: ["要点P1", "要点P2"],
        background: "背景B",
      },
      ["抜粋E1", "抜粋E2"],
    );
    expect(text.startsWith("抜粋E1")).toBe(true);
    expect(text.indexOf("抜粋E2")).toBeLessThan(text.indexOf("要約S"));
    expect(text).toContain("要約S");
    expect(text).toContain("要点P1");
    expect(text).toContain("要点P2");
    expect(text).toContain("背景B");
    expect(text.length).toBeLessThanOrEqual(4000);
  });

  it("長文・長い抜粋でも4000字を超えず、抜粋は1500字まで", () => {
    const long = buildQuizSourceText(
      {
        summary: "あ".repeat(2000),
        points: ["い".repeat(2000)],
        background: "う".repeat(2000),
      },
      ["え".repeat(3000)],
    );
    expect(long.length).toBeLessThanOrEqual(4000);
    expect(long.slice(0, 1500)).toBe("え".repeat(1500));
    expect(long.slice(1500, 1502)).toBe("\n\n");
    expect(long).not.toContain("え".repeat(1501));
    expect(long).toContain("あ".repeat(100));

    const noExcerpt = buildQuizSourceText({
      summary: "あ".repeat(2000),
      points: ["い".repeat(2000)],
      background: "う".repeat(2000),
    });
    expect(noExcerpt.length).toBeLessThanOrEqual(4000);
    expect(noExcerpt.startsWith("あ")).toBe(true);
  });

  it("空要素は除き、空の抜粋なら要約から始める", () => {
    const text = buildQuizSourceText(
      { summary: "S", points: ["", "P"], background: "" },
      ["", "  "],
    );
    expect(text).toBe("S\n\nP");
  });
});

describe("toQuizRecords", () => {
  it("5件のobjectiveルートクイズと5件のlearnイベントを作る", () => {
    const parsed = ObjectiveQuizSetSchema.safeParse(validObjectiveQuizSet);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const before = Date.now();
    const { quizzes, events } = toQuizRecords("a1", parsed.data, new Date(before));

    expect(quizzes).toHaveLength(5);
    expect(events).toHaveLength(5);
    expect(quizzes.every((q) => q.type === "objective")).toBe(true);
    expect(new Set(quizzes.map((q) => q.id)).size).toBe(5);
    expect(quizzes.map((q) => q.format)).toEqual(
      parsed.data.questions.map((q) => q.format),
    );
    expect(quizzes.map((q) => q.mode)).toEqual(
      parsed.data.questions.map((q) => q.mode),
    );

    for (const q of quizzes) {
      expect(q.articleId).toBe("a1");
      expect(q.id.startsWith("quiz-")).toBe(true);
      expect(q.format).toBeDefined();
      expect(q.mode).toBeDefined();
      expect(q.payload).toBeDefined();
      if (!q.payload) continue;
      expect(q.skill).toBe(skillForFormat(q.payload.format));
      expect(q.question).toBe(q.payload.prompt);
      expect(q.answer).toBe(formatCorrectAnswer(q.payload));
      expect(q.answer.length).toBeGreaterThan(0);
      expect("parentQuizId" in q).toBe(false);
      expect("origin" in q).toBe(false);
    }

    for (const e of events) {
      expect(e.id.startsWith("learn-")).toBe(true);
      expect(e.articleId).toBe("a1");
      expect(e.kind).toBe("quiz");
      expect(e.level).toBe(1);
      const due = new Date(e.dueAt).getTime();
      expect(due - before).toBeGreaterThanOrEqual(23 * 3600 * 1000);
      expect(due - before).toBeLessThanOrEqual(25 * 3600 * 1000);
    }
    for (const q of quizzes) {
      expect(events.some((e) => e.id === `learn-${q.id}`)).toBe(true);
    }
  });

  it("不正な問題セット（捏造・旧essay形式）は受け付けない", () => {
    expect(ObjectiveQuizSetSchema.safeParse({}).success).toBe(false);
    expect(
      ObjectiveQuizSetSchema.safeParse({
        questions: validObjectiveQuizSet.questions.slice(0, 4),
      }).success,
    ).toBe(false);
    expect(
      ObjectiveQuizSetSchema.safeParse({
        questions: Array.from({ length: 5 }, () => ({
          kind: "discovery",
          question: "Q",
          axes: ["essence", "logic", "evidence"],
          rubricHints: {
            essence: "a",
            logic: "b",
            evidence: "c",
          },
        })),
      }).success,
    ).toBe(false);
  });
});

describe("fetchAndSaveQuizzes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockTransactionPassthrough();
    vi.spyOn(db.quizzes, "toArray").mockResolvedValue([]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("excerpts付きで/api/analyze/quizを1回呼び、5問を1トランザクションで保存する", async () => {
    const fetchMock = vi.fn(async () => quizResponse());
    vi.stubGlobal("fetch", fetchMock);
    const quizPut = vi.spyOn(db.quizzes, "bulkPut").mockResolvedValue(undefined as never);
    const eventPut = vi.spyOn(db.learnEvents, "bulkPut").mockResolvedValue(undefined as never);

    const count = await fetchAndSaveQuizzes("a1", overview as never, {
      model: "m",
      excerpts: ["抜粋"],
    });

    expect(count).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/analyze/quiz");
    const body = JSON.parse(String(init.body)) as { text: string; model?: string };
    expect(typeof body.text).toBe("string");
    expect(body.text.length).toBeLessThanOrEqual(4000);
    expect(body.text.startsWith("抜粋")).toBe(true);
    expect(body.text).toContain("要約文");
    expect(body.model).toBe("m");

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(quizPut).toHaveBeenCalledTimes(1);
    expect(eventPut).toHaveBeenCalledTimes(1);
    const savedQuizzes = quizPut.mock.calls[0][0] as unknown as QuizEntry[];
    expect(savedQuizzes).toHaveLength(5);
    expect(savedQuizzes.every((q) => q.type === "objective")).toBe(true);
    expect(savedQuizzes.every((q) => q.articleId === "a1")).toBe(true);
    expect(savedQuizzes.every((q) => q.parentQuizId === undefined)).toBe(true);
    expect(savedQuizzes.every((q) => q.origin === undefined)).toBe(true);
    for (const q of savedQuizzes) {
      expect(q.payload).toBeDefined();
      if (!q.payload) continue;
      expect(q.question).toBe(q.payload.prompt);
      expect(q.answer).toBe(formatCorrectAnswer(q.payload));
      expect(q.skill).toBe(skillForFormat(q.payload.format));
    }
    const savedEvents = eventPut.mock.calls[0][0] as unknown as LearnEvent[];
    expect(savedEvents).toHaveLength(5);
    expect(savedEvents.every((e) => e.id.startsWith("learn-"))).toBe(true);
    expect(savedEvents.every((e) => e.kind === "quiz" && e.level === 1)).toBe(true);
  });

  it("API失敗時は書き込まずthrowする", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "確認できない" }), { status: 502 })),
    );
    const quizPut = vi.spyOn(db.quizzes, "bulkPut").mockResolvedValue(undefined as never);
    const eventPut = vi.spyOn(db.learnEvents, "bulkPut").mockResolvedValue(undefined as never);

    await expect(
      fetchAndSaveQuizzes("a1", overview as never, { excerpts: ["抜粋"] }),
    ).rejects.toThrow();

    // 失敗時は問題だけ残さず記事温存のため書き込まない
    expect(db.transaction).not.toHaveBeenCalled();
    expect(quizPut).not.toHaveBeenCalled();
    expect(eventPut).not.toHaveBeenCalled();
  });

  it("不正な問題セット応答は書き込まずthrowする", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ questions: objectiveSet.questions.slice(0, 4) }), {
          status: 200,
        }),
      ),
    );
    const quizPut = vi.spyOn(db.quizzes, "bulkPut").mockResolvedValue(undefined as never);

    await expect(fetchAndSaveQuizzes("a1", overview as never)).rejects.toThrow();
    expect(quizPut).not.toHaveBeenCalled();
  });

  it("同一記事に既にobjectiveルートがあれば再取得せず件数を返す", async () => {
    const roots = Array.from({ length: 5 }, (_, i) =>
      makeObjectiveRoot(`q-root-${i}`, "a1", i),
    );
    vi.mocked(db.quizzes.toArray).mockResolvedValue([
      ...roots,
      // 転用問題（parentQuizIdあり）はルートに数えない
      makeObjectiveRoot("q-transfer", "a1", 0, {
        parentQuizId: "q-root-0",
        origin: "transfer",
      }),
      // 別記事のルートも数えない
      makeObjectiveRoot("q-other", "a2", 1),
    ]);
    const fetchMock = vi.fn(async () => quizResponse());
    vi.stubGlobal("fetch", fetchMock);
    const quizPut = vi.spyOn(db.quizzes, "bulkPut").mockResolvedValue(undefined as never);
    const eventPut = vi.spyOn(db.learnEvents, "bulkPut").mockResolvedValue(undefined as never);

    const count = await fetchAndSaveQuizzes("a1", overview as never, {
      excerpts: ["抜粋"],
    });

    expect(count).toBe(5);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
    expect(quizPut).not.toHaveBeenCalled();
    expect(eventPut).not.toHaveBeenCalled();
  });
});

describe("analyzeAndSave integration (article preservation)", () => {
  let hook: MountedHook;

  beforeEach(async () => {
    vi.restoreAllMocks();
    mockTransactionPassthrough();
    vi.spyOn(db.quizzes, "toArray").mockResolvedValue([]);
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

  function stubOverviewAndQuiz(
    quizRes: () => Response,
    overviewBody: Record<string, unknown> = { ...overview, fromCache: false },
  ) {
    const fetchMock = vi.fn(async (url: unknown, _init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/api/analyze/overview")) {
        return new Response(JSON.stringify(overviewBody), { status: 200 });
      }
      if (u.includes("/api/analyze/quiz")) return quizRes();
      throw new Error(`unexpected fetch: ${u}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("quiz-200 → quizCount 5 + 記事保存を残す（抜粋は保存とクイズの両方に渡す）", async () => {
    const fetchMock = stubOverviewAndQuiz(() => quizResponse());
    const quizPut = vi.mocked(db.quizzes.bulkPut);
    const eventPut = vi.mocked(db.learnEvents.bulkPut);

    let result: { articleId: string; quizCount: number } | null = null;
    await act(async () => {
      result = await hook.current.analyzeAndSave({ text: "短いテスト記事本文である。" });
    });

    expect(result).toMatchObject({ articleId: "a-test", quizCount: 5 });
    // 記事保存は残る
    expect(saveArticle).toHaveBeenCalledTimes(1);
    expect(quizPut).toHaveBeenCalledTimes(1);
    expect(eventPut).toHaveBeenCalledTimes(1);
    const savedQuizzes = quizPut.mock.calls[0][0] as unknown as QuizEntry[];
    expect(savedQuizzes).toHaveLength(5);
    expect(savedQuizzes.every((q) => q.type === "objective")).toBe(true);
    expect(savedQuizzes.every((q) => q.articleId === "a-test")).toBe(true);
    const savedEvents = eventPut.mock.calls[0][0] as unknown as LearnEvent[];
    expect(savedEvents).toHaveLength(5);
    expect(hook.current.quizError).toBeNull();
    expect(hook.current.error).toBeNull();
    expect(hook.current.busy).toBe(false);

    // buildExcerpts(text) の結果が記事保存とクイズのソースの両方に入る
    const saveInput = vi.mocked(saveArticle).mock.calls[0][0];
    expect(saveInput.excerpt?.length).toBeGreaterThan(0);
    const quizCall = fetchMock.mock.calls.find(([u]) =>
      String(u).includes("/api/analyze/quiz"),
    );
    expect(quizCall).toBeDefined();
    const body = JSON.parse(String(quizCall![1]?.body)) as {
      text: string;
    };
    expect(body.text.startsWith(saveInput.excerpt![0])).toBe(true);
  });

  it("quiz-502 → quizCount 0 + 記事を残す + quiz専用エラー", async () => {
    stubOverviewAndQuiz(
      () => new Response(JSON.stringify({ message: "確認できない" }), { status: 502 }),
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

  it("fromCache:trueの概要でもquiz APIを呼び、同じ5問を新記事へ保存する", async () => {
    const fetchMock = stubOverviewAndQuiz(() => quizResponse(true), {
      ...overview,
      fromCache: true,
    });
    const quizPut = vi.mocked(db.quizzes.bulkPut);
    const eventPut = vi.mocked(db.learnEvents.bulkPut);

    let result: {
      articleId: string;
      fromCache: boolean;
      quizCount: number;
    } | null = null;
    await act(async () => {
      result = await hook.current.analyzeAndSave({ text: "キャッシュ概要の記事本文である。" });
    });

    expect(result).toMatchObject({
      articleId: "a-test",
      fromCache: true,
      quizCount: 5,
    });
    expect(saveArticle).toHaveBeenCalledTimes(1);
    const quizCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/api/analyze/quiz"),
    );
    expect(quizCalls).toHaveLength(1);
    expect(quizPut).toHaveBeenCalledTimes(1);
    const savedQuizzes = quizPut.mock.calls[0][0] as unknown as QuizEntry[];
    expect(savedQuizzes).toHaveLength(5);
    expect(savedQuizzes.every((q) => q.articleId === "a-test")).toBe(true);
    expect(savedQuizzes.every((q) => q.type === "objective")).toBe(true);
    expect(eventPut).toHaveBeenCalledTimes(1);
    expect(eventPut.mock.calls[0][0]).toHaveLength(5);
    expect(hook.current.quizError).toBeNull();
    expect(hook.current.error).toBeNull();
    expect(hook.current.busy).toBe(false);
  });

  it("同一本文の再保存でも新記事に5問を保存し、quiz APIを再度呼ぶ", async () => {
    const fetchMock = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/api/analyze/overview")) {
        return new Response(JSON.stringify({ ...overview, fromCache: false }), {
          status: 200,
        });
      }
      if (u.includes("/api/analyze/quiz")) {
        // サーバーの共有バンクから同じ5問が返る（AI再生成なし）
        return quizResponse(true);
      }
      throw new Error(`unexpected fetch: ${u}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(saveArticle)
      .mockResolvedValueOnce({ id: "a-1" } as never)
      .mockResolvedValueOnce({ id: "a-2" } as never);
    const quizPut = vi.mocked(db.quizzes.bulkPut);

    let first: { articleId: string; quizCount: number } | null = null;
    let second: {
      articleId: string;
      fromCache: boolean;
      quizCount: number;
    } | null = null;
    await act(async () => {
      first = await hook.current.analyzeAndSave({ text: "同一本文の再保存テスト。" });
    });
    await act(async () => {
      second = await hook.current.analyzeAndSave({ text: "同一本文の再保存テスト。" });
    });

    expect(first).toMatchObject({ articleId: "a-1", quizCount: 5 });
    expect(second).toMatchObject({
      articleId: "a-2",
      fromCache: true,
      quizCount: 5,
    });
    const quizCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/api/analyze/quiz"),
    );
    expect(quizCalls).toHaveLength(2);
    expect(saveArticle).toHaveBeenCalledTimes(2);
    expect(quizPut).toHaveBeenCalledTimes(2);
    const secondSaved = quizPut.mock.calls[1][0] as unknown as QuizEntry[];
    expect(secondSaved).toHaveLength(5);
    expect(secondSaved.every((q) => q.articleId === "a-2")).toBe(true);
    expect(hook.current.busy).toBe(false);
    expect(hook.current.error).toBeNull();
    expect(hook.current.quizError).toBeNull();
  });

  it("保存された記事に既にobjectiveルートがあればクイズAPIを再取得しない", async () => {
    vi.mocked(db.quizzes.toArray).mockResolvedValue(
      Array.from({ length: 5 }, (_, i) => makeObjectiveRoot(`q-existing-${i}`, "a-test", i)),
    );
    const fetchMock = stubOverviewAndQuiz(() => {
      throw new Error("should not fetch quiz");
    });
    const quizPut = vi.mocked(db.quizzes.bulkPut);

    let result: { articleId: string; quizCount: number } | null = null;
    await act(async () => {
      result = await hook.current.analyzeAndSave({ text: "既存問題がある記事の再保存。" });
    });

    expect(result).toMatchObject({ articleId: "a-test", quizCount: 5 });
    const quizCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/api/analyze/quiz"),
    );
    expect(quizCalls).toHaveLength(0);
    expect(quizPut).not.toHaveBeenCalled();
    expect(saveArticle).toHaveBeenCalledTimes(1);
    expect(hook.current.quizError).toBeNull();
    expect(hook.current.busy).toBe(false);
  });
});
