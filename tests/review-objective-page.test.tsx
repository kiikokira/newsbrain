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
import type { ObjectiveFeedback, ObjectiveQuiz } from "../lib/schemas";
import { formatCorrectAnswer } from "../lib/objective-grading";
import { skillForFormat } from "../lib/objective-quiz";
import { OBJECTIVE_FEEDBACK_ERROR_FALLBACK } from "../lib/objective-feedback-client";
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

const personalFeedback: ObjectiveFeedback = {
  headline: "個別フィードバックの見出し",
  diagnosis: "個別フィードバックの診断",
  keyDistinction: "個別フィードバックの押さえる区別",
  nextAction: "個別フィードバックの次の行動",
  essayConnection: "個別フィードバックの小論文との接続",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function feedbackResponse(): Response {
  return jsonResponse({ feedback: personalFeedback });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === "/api/analyze/objective-feedback") {
        return feedbackResponse();
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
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
    await waitFor(
      () => (container.textContent ?? "").includes(personalFeedback.headline),
      "個別フィードバック表示",
    );

    // AI採点・転用APIのfetchは呼ばれず、個別フィードバックAPIのみ1回呼ばれる
    const gradeCalls = fetchMock.mock.calls.filter(
      (call) => call[0] === "/api/analyze/grade",
    );
    expect(gradeCalls).toHaveLength(0);
    const transferCalls = fetchMock.mock.calls.filter(
      (call) => call[0] === "/api/analyze/transfer",
    );
    expect(transferCalls).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/analyze/objective-feedback");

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

describe("ReviewPage objective personal feedback integration", () => {
  it("回答直後に静的結果を表示し、個別フィードバックを非同期に1回取得して解決後に5要素を表示する", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    const second = objectiveQuiz(
      "root-2",
      "a-second",
      choicePayload("2問目の問題文はどれか。", "2問目"),
    );
    quizStore = [root, second];
    articleStore = [
      makeArticle("a-root", "元記事タイトル", {
        summary: "元記事の要約",
        points: ["元記事の要点"],
        excerpt: ["元記事の抜粋"],
      }),
      makeArticle("a-second", "2問目の記事タイトル"),
    ];
    const pending = deferred<Response>();
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => {
      if (url === "/api/analyze/objective-feedback") return pending.promise;
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));
    await waitFor(
      () => (container.textContent ?? "").includes("元の問題文はどれか。"),
      "問題表示",
    );
    await click(findButton(container, "元の選択肢A"));
    await click(findButton(container, "回答する"));

    await waitFor(
      () => (container.textContent ?? "").includes("不正解"),
      "採点結果表示",
    );
    await waitFor(
      () =>
        (container.textContent ?? "").includes(
          "あなた専用フィードバックを生成中…",
        ),
      "フィードバック生成中表示",
    );

    // フィードバックpromiseを保留している間も静的結果は表示される
    const pendingText = container.textContent ?? "";
    expect(pendingText).toContain(rootPayload.explanation.correct);
    expect(pendingText).toContain(rootPayload.explanation.essayTip);
    expect(pendingText).toContain(rootPayload.explanation.background);
    expect(pendingText).not.toContain(personalFeedback.headline);
    // フィードバック待ちで次の問題へのボタンは無効化されない
    expect(findButton(container, "次の問題へ").disabled).toBe(false);

    const feedbackCalls = () =>
      fetchMock.mock.calls.filter(
        (call) => call[0] === "/api/analyze/objective-feedback",
      );
    expect(feedbackCalls()).toHaveLength(1);

    await act(async () => {
      pending.resolve(feedbackResponse());
    });
    await waitFor(
      () =>
        (container.textContent ?? "").includes(personalFeedback.headline),
      "個別フィードバック表示",
    );

    const readyText = container.textContent ?? "";
    const order = [
      "あなた専用フィードバック",
      personalFeedback.headline,
      "診断",
      personalFeedback.diagnosis,
      "押さえる区別",
      personalFeedback.keyDistinction,
      "次の行動",
      personalFeedback.nextAction,
      "小論文との接続",
      personalFeedback.essayConnection,
    ];
    let lastIndex = -1;
    for (const text of order) {
      const index = readyText.indexOf(text);
      expect(index, text).toBeGreaterThan(lastIndex);
      lastIndex = index;
    }
    expect(readyText).toContain(rootPayload.explanation.correct);
    expect(readyText).not.toContain("あなた専用フィードバックを生成中…");
    expect(feedbackCalls()).toHaveLength(1);

    await click(findButton(container, "次の問題へ"));
    await waitFor(
      () =>
        (container.textContent ?? "").includes("2問目の問題文はどれか。"),
      "次の問題表示",
    );
    expect(feedbackCalls()).toHaveLength(1);
  });

  it("フィードバック取得が502でも例外でも保存は1回だけ・静的解説と次回日時を残してフォールバック文言を表示し、AI採点は呼ばない", async () => {
    for (const mode of ["502", "reject"] as const) {
      quizStore = [
        objectiveQuiz("root-1", "a-root", rootPayload),
        objectiveQuiz(
          "root-2",
          "a-second",
          choicePayload("2問目の問題文はどれか。", "2問目"),
        ),
      ];
      attemptStore = [];
      eventStore = [];
      articleStore = [
        makeArticle("a-root", "元記事タイトル", {
          summary: "元記事の要約",
          excerpt: ["元記事の抜粋"],
        }),
        makeArticle("a-second", "2問目の記事タイトル"),
      ];
      const fetchMock = vi.fn((url: string, _init?: RequestInit) => {
        if (url === "/api/analyze/objective-feedback") {
          if (mode === "502") {
            return Promise.resolve(
              jsonResponse({ message: "確認できない" }, 502),
            );
          }
          return Promise.reject(new Error("network down"));
        }
        return Promise.reject(new Error(`unexpected fetch: ${url}`));
      });
      vi.stubGlobal("fetch", fetchMock);

      const { container, unmount } = await mount(
        React.createElement(ReviewPage),
      );
      await waitFor(
        () => (container.textContent ?? "").includes("元の問題文はどれか。"),
        `問題表示(${mode})`,
      );
      await click(findButton(container, "元の選択肢A"));
      await click(findButton(container, "回答する"));

      await waitFor(
        () => (container.textContent ?? "").includes("不正解"),
        `採点結果表示(${mode})`,
      );
      await waitFor(
        () =>
          (container.textContent ?? "").includes(
            OBJECTIVE_FEEDBACK_ERROR_FALLBACK,
          ),
        `フォールバック文言(${mode})`,
      );

      const text = container.textContent ?? "";
      expect(text).toContain(rootPayload.explanation.correct);
      expect(text).toContain(rootPayload.explanation.essayTip);
      expect(text).toContain(rootPayload.explanation.background);
      const savedEvent = eventStore[0];
      expect(savedEvent).toBeDefined();
      expect(text).toContain(
        `次回 ${new Date(savedEvent.dueAt).toLocaleString("ja-JP")}`,
      );
      expect(text).not.toContain("あなた専用フィードバックを生成中…");
      expect(findButton(container, "次の問題へ").disabled).toBe(false);

      expect(attemptStore).toHaveLength(1);
      expect(eventStore).toHaveLength(1);
      expect(vi.mocked(db.attempts.put)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(db.learnEvents.put)).toHaveBeenCalledTimes(1);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe(
        "/api/analyze/objective-feedback",
      );
      expect(
        fetchMock.mock.calls.some(
          (call) => call[0] === "/api/analyze/grade",
        ),
      ).toBe(false);

      await unmount();
      vi.mocked(db.attempts.put).mockClear();
      vi.mocked(db.learnEvents.put).mockClear();
    }
  });

  it("個別フィードバックPOST本文に表示中問題の記事文脈・question・responseを送り、correctは含めない", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    quizStore = [
      root,
      objectiveQuiz(
        "root-2",
        "a-second",
        choicePayload("2問目の問題文はどれか。", "2問目"),
      ),
    ];
    articleStore = [
      makeArticle("a-root", "元記事タイトル", {
        summary: "表示中記事の要約",
        points: ["表示中記事の要点1", "表示中記事の要点2"],
        excerpt: ["表示中記事の抜粋1", "表示中記事の抜粋2"],
      }),
      makeArticle("a-second", "2問目の記事タイトル"),
    ];
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === "/api/analyze/objective-feedback") return feedbackResponse();
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));
    await waitFor(
      () => (container.textContent ?? "").includes("元の問題文はどれか。"),
      "問題表示",
    );
    await click(findButton(container, "元の選択肢A"));
    await click(findButton(container, "回答する"));
    await waitFor(
      () =>
        (container.textContent ?? "").includes(personalFeedback.headline),
      "個別フィードバック表示",
    );

    const call = fetchMock.mock.calls.find(
      (c) => c[0] === "/api/analyze/objective-feedback",
    );
    if (!call) throw new Error("feedback fetch not called");
    const init = call[1] as RequestInit;
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      "question",
      "response",
      "sourceContext",
    ]);
    expect(body.question).toEqual(rootPayload);
    expect(body.response).toEqual({ mode: "choice", optionId: "o1" });
    expect(body).not.toHaveProperty("correct");
    const sourceContext = String(body.sourceContext);
    for (const part of [
      "表示中記事の要約",
      "表示中記事の要点1",
      "表示中記事の要点2",
      "表示中記事の抜粋1",
      "表示中記事の抜粋2",
    ]) {
      expect(sourceContext).toContain(part);
    }
  });

  it("子問題の回答では子問題の記事文脈を使い、attempt.rootQuizIdはルートIDのまま", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    const reusable = objectiveQuiz("reusable-1", "a-other", otherPayload);
    quizStore = [root, reusable];
    attemptStore = [makeWrongAttempt(root.id, root.articleId)];
    eventStore = [makeDueEvent(root.id, root.articleId)];
    articleStore = [
      makeArticle("a-root", "元記事タイトル", {
        summary: "元記事の要約",
        points: ["元記事の要点"],
        excerpt: ["元記事の抜粋"],
      }),
      makeArticle("a-other", "別記事タイトル", {
        summary: "別記事の要約",
        points: ["別記事の要点"],
        excerpt: ["別記事の抜粋"],
      }),
    ];
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === "/api/analyze/objective-feedback") return feedbackResponse();
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));
    await waitFor(
      () => (container.textContent ?? "").includes("別記事の類題"),
      "類題表示",
    );
    const child = quizStore.find((q) => q.parentQuizId === root.id);
    expect(child).toBeDefined();
    if (!child) return;

    await click(findButton(container, "別記事の選択肢A"));
    await click(findButton(container, "回答する"));
    await waitFor(
      () =>
        (container.textContent ?? "").includes(personalFeedback.headline),
      "個別フィードバック表示",
    );

    const call = fetchMock.mock.calls.find(
      (c) => c[0] === "/api/analyze/objective-feedback",
    );
    if (!call) throw new Error("feedback fetch not called");
    const body = JSON.parse(String((call[1] as RequestInit).body)) as Record<
      string,
      unknown
    >;
    expect(body.question).toEqual(otherPayload);
    expect(body.response).toEqual({ mode: "choice", optionId: "o1" });
    const sourceContext = String(body.sourceContext);
    expect(sourceContext).toBe(
      "別記事の要約\n\n別記事の要点\n\n別記事の抜粋",
    );
    expect(sourceContext).not.toContain("元記事");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/analyze/objective-feedback",
    );

    const savedAttempt = attemptStore[attemptStore.length - 1];
    expect(savedAttempt.quizId).toBe(child.id);
    expect(savedAttempt.rootQuizId).toBe(root.id);
    expect(savedAttempt.articleId).toBe("a-other");
    const savedEvent = eventStore[eventStore.length - 1];
    expect(savedEvent.id).toBe(`learn-${root.id}`);
    expect(savedEvent.articleId).toBe("a-root");
  });

  it("最後の期限カードでも回答結果と個別フィードバックを表示し続け、次の問題へで完了画面を表示する", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    quizStore = [root];
    articleStore = [
      makeArticle("a-root", "元記事タイトル", {
        summary: "元記事の要約",
        points: ["元記事の要点"],
        excerpt: ["元記事の抜粋"],
      }),
    ];
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === "/api/analyze/objective-feedback") return feedbackResponse();
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));
    await waitFor(
      () => (container.textContent ?? "").includes("元の問題文はどれか。"),
      "問題表示",
    );
    await click(findButton(container, "元の選択肢A"));
    await click(findButton(container, "回答する"));

    await waitFor(
      () =>
        (container.textContent ?? "").includes(personalFeedback.headline),
      "最後のカードの個別フィードバック表示",
    );

    const resultText = container.textContent ?? "";
    expect(resultText).not.toContain("期限前のカードはありません");
    expect(resultText).not.toContain("今日の復習は完了です");
    expect(resultText).toContain("不正解");
    expect(resultText).toContain("正しい答え");
    expect(resultText).toContain(rootPayload.explanation.correct);
    expect(resultText).toContain(rootPayload.explanation.essayTip);
    expect(resultText).toContain(rootPayload.explanation.background);
    for (const value of Object.values(personalFeedback)) {
      expect(resultText).toContain(value);
    }
    expect(findButton(container, "次の問題へ").disabled).toBe(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/analyze/objective-feedback",
    );
    expect(
      fetchMock.mock.calls.some((call) => call[0] === "/api/analyze/grade"),
    ).toBe(false);
    expect(attemptStore).toHaveLength(1);
    expect(eventStore).toHaveLength(1);
    expect(vi.mocked(db.attempts.put)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(db.learnEvents.put)).toHaveBeenCalledTimes(1);

    await click(findButton(container, "次の問題へ"));
    await waitFor(
      () =>
        (container.textContent ?? "").includes("今日の復習は完了です") &&
        (container.textContent ?? "").includes("0/1問正解（正答率0%）"),
      "完了画面表示",
    );
    const completeText = container.textContent ?? "";
    expect(completeText).toContain("今日の復習は完了です");
    expect(completeText).toContain("0/1問正解（正答率0%）");
    expect(completeText).toContain("次回 ");
    expect(completeText).not.toContain("期限前のカードはありません");
    expect(completeText).not.toContain("元の問題文はどれか。");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("初期状態で期限前カードのみのときは既存の期限前カードなし表示を出す", async () => {
    const root = objectiveQuiz("root-1", "a-root", rootPayload);
    quizStore = [root];
    attemptStore = [
      {
        id: "att-correct",
        quizId: root.id,
        articleId: root.articleId,
        correct: true,
        score: 100,
        reason: "正解",
        at: "2026-12-24T01:00:00.000Z",
      },
    ];
    eventStore = [
      {
        id: `learn-${root.id}`,
        articleId: root.articleId,
        kind: "review",
        dueAt: "2099-01-01T00:00:00.000Z",
        level: 2,
      },
    ];
    articleStore = [makeArticle("a-root", "元記事タイトル")];
    const fetchMock = vi.fn(async (url: string) => {
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = await mount(React.createElement(ReviewPage));
    await waitFor(
      () =>
        (container.textContent ?? "").includes("期限前のカードはありません"),
      "期限前カードなし表示",
    );
    const text = container.textContent ?? "";
    expect(text).toContain("今日の復習は完了です");
    expect(text).not.toContain("元の問題文はどれか。");
    expect(text).not.toContain("問正解（正答率");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
