// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ReviewPage from "../app/review/page";
import {
  db,
  type AttemptEntry,
  type LearnEvent,
  type QuizEntry,
} from "../lib/db";
import type { ObjectiveQuiz } from "../lib/schemas";
import { formatCorrectAnswer } from "../lib/objective-grading";
import { skillForFormat } from "../lib/objective-quiz";
import type { Article } from "../lib/validate";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function choicePayload(
  prompt: string,
  optionPrefix: string,
): ObjectiveQuiz {
  return {
    mode: "choice",
    format: "data_reading",
    prompt,
    material: "資料: 売上は1000億円だった。",
    options: [
      { id: "o1", text: `${optionPrefix}選択肢A` },
      { id: "o2", text: `${optionPrefix}選択肢B` },
      { id: "o3", text: `${optionPrefix}選択肢C` },
    ],
    answerId: "o2",
    explanation: {
      correct: `${optionPrefix}の解説correct`,
      wrongChoices: [
        { optionId: "o1", reason: `${optionPrefix}の誤答理由1` },
        { optionId: "o3", reason: `${optionPrefix}の誤答理由3` },
      ],
      essayTip: `${optionPrefix}の応用`,
      background: `${optionPrefix}の背景`,
    },
  };
}

function objectiveQuiz(
  id: string,
  articleId: string,
  payload: ObjectiveQuiz,
  extra: Partial<QuizEntry> = {},
): QuizEntry {
  return {
    id,
    articleId,
    type: "objective",
    question: payload.prompt,
    answer: formatCorrectAnswer(payload),
    format: payload.format,
    mode: payload.mode,
    skill: skillForFormat(payload.format),
    payload,
    ...extra,
  };
}

function makeArticle(
  id: string,
  title: string,
  extra: Partial<Article> = {},
): Article {
  return {
    id,
    title,
    savedAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    category: "経済・金融",
    excerpt: [],
    fav: false,
    memo: "",
    ...extra,
  };
}

function makeWrongAttempt(quizId: string, articleId: string): AttemptEntry {
  return {
    id: "att-wrong",
    quizId,
    articleId,
    correct: false,
    score: 0,
    reason: "過去の誤答",
    at: "2026-12-24T01:00:00.000Z",
  };
}

function makeDueEvent(rootId: string, articleId: string): LearnEvent {
  return {
    id: `learn-${rootId}`,
    articleId,
    kind: "review",
    dueAt: "2026-12-01T00:00:00.000Z",
    level: 1,
  };
}

interface Mounted {
  container: HTMLElement;
  unmount(): Promise<void>;
}

const mounted: Mounted[] = [];
const rootPayload = choicePayload("元の問題文はどれか。", "元の");
const otherPayload = choicePayload("別記事の問題文はどれか。", "別記事の");

let quizStore: QuizEntry[] = [];
let attemptStore: AttemptEntry[] = [];
let eventStore: LearnEvent[] = [];
let articleStore: Article[] = [];

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(
  predicate: () => boolean,
  message: string,
): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (predicate()) return;
    await flush();
  }
  throw new Error(`waitFor timeout: ${message}`);
}

async function mount(element: React.ReactElement): Promise<Mounted> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  const entry: Mounted = {
    container,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
  mounted.push(entry);
  return entry;
}

function hasBadge(scope: ParentNode, text: string): boolean {
  return Array.from(scope.querySelectorAll("span")).some(
    (span) => (span.textContent ?? "").trim() === text,
  );
}

function findButton(scope: ParentNode, text: string): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find((b) =>
    (b.textContent ?? "").includes(text),
  );
  if (!match) {
    throw new Error(
      `button not found: ${text}; candidates=${Array.from(
        scope.querySelectorAll("button"),
      )
        .map((b) => b.textContent)
        .join(" | ")}`,
    );
  }
  return match;
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  quizStore = [];
  attemptStore = [];
  eventStore = [];
  articleStore = [];

  vi.spyOn(db.quizzes, "toArray").mockImplementation(
    (async () => [...quizStore]) as never,
  );
  vi.spyOn(db.quizzes, "put").mockImplementation((async (quiz: QuizEntry) => {
    quizStore.push(quiz);
    return quiz.id;
  }) as never);
  vi.spyOn(db.attempts, "orderBy").mockReturnValue({
    toArray: async () => [...attemptStore],
  } as never);
  vi.spyOn(db.attempts, "put").mockImplementation((async (
    attempt: AttemptEntry,
  ) => {
    attemptStore.push(attempt);
    return attempt.id;
  }) as never);
  vi.spyOn(db.learnEvents, "toArray").mockImplementation(
    (async () => [...eventStore]) as never,
  );
  vi.spyOn(db.learnEvents, "put").mockImplementation((async (
    event: LearnEvent,
  ) => {
    eventStore.push(event);
    return event.id;
  }) as never);
  vi.spyOn(db.articles, "toArray").mockImplementation(
    (async () => [...articleStore]) as never,
  );
  vi.spyOn(db, "transaction").mockImplementation((async (
    ...args: unknown[]
  ): Promise<unknown> => {
    const fn = args[args.length - 1] as () => Promise<unknown>;
    return await fn();
  }) as never);
});

afterEach(async () => {
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (entry) await entry.unmount();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ReviewPage objective transfer integration", () => {
  it("不正解ルートが別記事の類題に差し替わり、AI採点なしで子ID試行＋ルートSRSイベントを保存する", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    const reusable = objectiveQuiz("reusable-1", "a-other", otherPayload);
    quizStore = [root, reusable];
    attemptStore = [makeWrongAttempt(root.id, root.articleId)];
    eventStore = [makeDueEvent(root.id, root.articleId)];
    articleStore = [
      makeArticle("a-root", "元記事タイトル", {
        summary: "元記事の要約",
        excerpt: ["元記事の抜粋"],
      }),
      makeArticle("a-other", "別記事タイトル", {
        summary: "別記事の要約",
        excerpt: ["別記事の抜粋"],
      }),
    ];
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));

    await waitFor(
      () => (container.textContent ?? "").includes("別記事の類題"),
      "類題表示",
    );
    const text = container.textContent ?? "";
    expect(text).not.toContain("元の問題文はどれか。");
    expect(text).toContain("別記事の問題文はどれか。");
    expect(hasBadge(container, "別記事の類題")).toBe(true);
    expect(text).toContain("別記事タイトル");
    expect(text).toContain("元記事タイトル");

    const child = quizStore.find((q) => q.parentQuizId === root.id);
    expect(child).toBeDefined();
    if (!child) return;
    expect(child.articleId).toBe("a-other");
    expect(child.origin).toBe("reuse");

    // 子問題の選択肢をタップして回答
    await click(findButton(container, "別記事の選択肢A"));
    const answerButton = findButton(container, "回答する");
    expect(answerButton.disabled).toBe(false);
    await click(answerButton);

    await waitFor(
      () => (container.textContent ?? "").includes("不正解"),
      "採点結果表示",
    );
    await flush();

    // AI採点・転用APIのfetchは一切呼ばれない
    expect(fetchMock).not.toHaveBeenCalled();
    const gradeCalls = fetchMock.mock.calls.filter(
      (call) => call[0] === "/api/analyze/grade",
    );
    expect(gradeCalls).toHaveLength(0);

    // 保存されたAttemptEntryは子ID・ルートID・子記事IDを持つ
    const savedAttempt = attemptStore[attemptStore.length - 1];
    expect(savedAttempt.quizId).toBe(child.id);
    expect(savedAttempt.rootQuizId).toBe(root.id);
    expect(savedAttempt.articleId).toBe("a-other");
    expect(savedAttempt.correct).toBe(false);

    // LearnEventはルートID・ルート記事に紐づく
    const savedEvent = eventStore[eventStore.length - 1];
    expect(savedEvent.id).toBe(`learn-${root.id}`);
    expect(savedEvent.articleId).toBe("a-root");
    expect(savedEvent.kind).toBe("review");

    // 回答後のstate更新で転用が重複生成されない
    const quizPut = vi.mocked(db.quizzes.put);
    expect(quizPut).toHaveBeenCalledTimes(1);
    expect(quizStore.filter((q) => q.parentQuizId === root.id)).toHaveLength(1);
  });

  it("類題を用意できないときは元問題とフォールバック文言を表示する", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    quizStore = [root];
    attemptStore = [makeWrongAttempt(root.id, root.articleId)];
    eventStore = [makeDueEvent(root.id, root.articleId)];
    articleStore = [makeArticle("a-root", "元記事タイトル")];
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));

    await waitFor(
      () =>
        (container.textContent ?? "").includes(
          "別記事の類題を用意できないため、元の問題で復習します",
        ),
      "フォールバック文言",
    );
    const text = container.textContent ?? "";
    expect(text).toContain("元の問題文はどれか。");
    expect(text).toContain("元の選択肢A");
    expect(text).toContain("元記事タイトル");
    expect(hasBadge(container, "別記事の類題")).toBe(false);
    expect(text).not.toContain("出題記事:");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("解決中は準備中を表示して回答ボタンを無効化し、失敗時は元問題へフォールバックする", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    quizStore = [root];
    attemptStore = [makeWrongAttempt(root.id, root.articleId)];
    eventStore = [makeDueEvent(root.id, root.articleId)];
    articleStore = [
      makeArticle("a-root", "元記事タイトル", { summary: "元記事の要約" }),
      makeArticle("a-other", "別記事タイトル", {
        savedAt: "2026-12-19T00:00:00.000Z",
        summary: "別記事の要約",
      }),
    ];
    let resolveFetch: ((res: Response) => void) | null = null;
    const fetchMock = vi.fn(
      (_url: string, _init?: RequestInit) =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));

    await waitFor(
      () => (container.textContent ?? "").includes("類題を準備中…"),
      "準備中表示",
    );
    const answerButton = findButton(container, "回答する");
    expect(answerButton.disabled).toBe(true);
    const skipButton = findButton(container, "あとで解く");
    expect(skipButton.disabled).toBe(true);
    expect(
      fetchMock.mock.calls.some((call) => call[0] === "/api/analyze/transfer"),
    ).toBe(true);
    expect(
      fetchMock.mock.calls.some((call) => call[0] === "/api/analyze/grade"),
    ).toBe(false);

    await act(async () => {
      resolveFetch?.(
        new Response(JSON.stringify({ message: "確認できない" }), {
          status: 502,
        }),
      );
    });

    await waitFor(
      () =>
        (container.textContent ?? "").includes(
          "別記事の類題を用意できないため、元の問題で復習します",
        ),
      "フォールバック文言",
    );
    const text = container.textContent ?? "";
    expect(text).not.toContain("類題を準備中…");
    expect(text).toContain("元の問題文はどれか。");
    expect(hasBadge(container, "別記事の類題")).toBe(false);
    expect(findButton(container, "あとで解く").disabled).toBe(false);
    expect(
      fetchMock.mock.calls.some((call) => call[0] === "/api/analyze/grade"),
    ).toBe(false);
  });

  it("あとで解く→2周目でも子問題を重複生成せず転用APIを再呼び出ししない", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    quizStore = [root];
    attemptStore = [makeWrongAttempt(root.id, root.articleId)];
    eventStore = [makeDueEvent(root.id, root.articleId)];
    articleStore = [
      makeArticle("a-root", "元記事タイトル", { summary: "元記事の要約" }),
      makeArticle("a-other", "別記事タイトル", {
        savedAt: "2026-12-19T00:00:00.000Z",
        summary: "別記事の要約",
      }),
    ];
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            candidateId: "c1",
            question: otherPayload,
            fromCache: false,
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));

    await waitFor(
      () => hasBadge(container, "別記事の類題"),
      "初回の類題表示",
    );
    const child = quizStore.find((q) => q.parentQuizId === root.id);
    expect(child).toBeDefined();
    expect(quizStore.filter((q) => q.parentQuizId === root.id)).toHaveLength(1);
    expect(vi.mocked(db.quizzes.put)).toHaveBeenCalledTimes(1);
    expect(
      fetchMock.mock.calls.filter(
        (call) => call[0] === "/api/analyze/transfer",
      ),
    ).toHaveLength(1);

    // あとで解く → 2周目（同じルートが再表示される）
    await click(findButton(container, "あとで解く"));

    await waitFor(
      () =>
        hasBadge(container, "別記事の類題") &&
        !(container.textContent ?? "").includes("類題を準備中…"),
      "2周目の類題再表示",
    );
    await flush();

    expect(quizStore.filter((q) => q.parentQuizId === root.id)).toHaveLength(1);
    expect(vi.mocked(db.quizzes.put)).toHaveBeenCalledTimes(1);
    expect(
      fetchMock.mock.calls.filter(
        (call) => call[0] === "/api/analyze/transfer",
      ),
    ).toHaveLength(1);
    expect(quizStore.find((q) => q.parentQuizId === root.id)?.id).toBe(child?.id);
  });

  it("解決中に依存が更新されても転用APIを二重呼び出しせず結果を表示する", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    quizStore = [root];
    attemptStore = [makeWrongAttempt(root.id, root.articleId)];
    eventStore = [makeDueEvent(root.id, root.articleId)];
    articleStore = [
      makeArticle("a-root", "元記事タイトル", { summary: "元記事の要約" }),
      makeArticle("a-other", "別記事タイトル", {
        savedAt: "2026-12-19T00:00:00.000Z",
        summary: "別記事の要約",
      }),
    ];
    let resolveFirstQuizzes: ((qs: QuizEntry[]) => void) | null = null;
    const firstQuizzes = new Promise<QuizEntry[]>((resolve) => {
      resolveFirstQuizzes = resolve;
    });
    vi.mocked(db.quizzes.toArray).mockImplementationOnce(
      (() => firstQuizzes) as never,
    );
    let resolveFetch: ((res: Response) => void) | null = null;
    const fetchMock = vi.fn(
      (_url: string, _init?: RequestInit) =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(ReviewPage),
      ),
    );

    await waitFor(
      () =>
        fetchMock.mock.calls.some(
          (call) => call[0] === "/api/analyze/transfer",
        ),
      "転用API呼び出し",
    );

    // StrictModeの初回refresh遅延分が解決し、解決中にquizzes等の依存が更新される
    await act(async () => {
      resolveFirstQuizzes?.([...quizStore]);
    });
    await flush();

    const transferCalls = () =>
      fetchMock.mock.calls.filter(
        (call) => call[0] === "/api/analyze/transfer",
      );
    expect(transferCalls()).toHaveLength(1);

    await act(async () => {
      resolveFetch?.(
        new Response(
          JSON.stringify({
            candidateId: "c1",
            question: otherPayload,
            fromCache: false,
          }),
          { status: 200 },
        ),
      );
    });

    await waitFor(
      () => hasBadge(container, "別記事の類題"),
      "類題表示",
    );
    await flush();

    expect(transferCalls()).toHaveLength(1);
    expect(vi.mocked(db.quizzes.put)).toHaveBeenCalledTimes(1);
    expect(quizStore.filter((q) => q.parentQuizId === root.id)).toHaveLength(1);
  });

  it("復習カードが無いときは5問の短答式問題を保存する案内を表示する", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = await mount(React.createElement(ReviewPage));
    await waitFor(
      () => (container.textContent ?? "").includes("まだ復習カードがありません"),
      "空状態表示",
    );
    const text = container.textContent ?? "";
    expect(text).toContain("5問の短答式問題を保存してください");
    expect(text).not.toContain("理解度問題を保存してください");
  });
});
