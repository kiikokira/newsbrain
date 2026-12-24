import { describe, expect, it, vi } from "vitest";
import type { AttemptEntry, QuizEntry } from "../lib/db";
import type { ObjectiveQuiz } from "../lib/schemas";
import { formatCorrectAnswer } from "../lib/objective-grading";
import { skillForFormat } from "../lib/objective-quiz";
import { createObjectiveAttempt } from "../lib/objective-attempts";
import {
  attemptsForRoot,
  latestAttemptForRoot,
  rootQuizIdForAttempt,
  rootQuizzes,
} from "../lib/review-queue";

const choiceQuiz: ObjectiveQuiz = {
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
      { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ],
    essayTip: "主張とテーマを区別する。",
    background: "背景知識。",
  },
};

type ObjectiveEntry = QuizEntry & { type: "objective"; payload: ObjectiveQuiz };

function makeEntry(
  id: string,
  articleId: string,
  extra: Partial<QuizEntry> = {},
): ObjectiveEntry {
  return {
    id,
    articleId,
    question: choiceQuiz.prompt,
    answer: formatCorrectAnswer(choiceQuiz),
    format: choiceQuiz.format,
    mode: choiceQuiz.mode,
    skill: skillForFormat(choiceQuiz.format),
    ...extra,
    type: "objective",
    payload: choiceQuiz,
  };
}

function makeAttempt(
  id: string,
  quizId: string,
  at: string,
  extra: Partial<AttemptEntry> = {},
): AttemptEntry {
  return {
    id,
    quizId,
    articleId: "a-root",
    correct: false,
    at,
    ...extra,
  };
}

const NOW = new Date("2026-12-24T00:00:00.000Z");
const DAY_MS = 86_400_000;

describe("createObjectiveAttempt", () => {
  it("ルート問題に正解（level1）→ level2・3日後due・score100・rootQuizId=root", () => {
    const root = makeEntry("root-1", "a-root");
    const result = createObjectiveAttempt({
      rootQuizId: root.id,
      rootArticleId: root.articleId,
      displayQuiz: root,
      response: { mode: "choice", optionId: "o2" },
      currentLevel: 1,
      now: NOW,
    });

    expect(result.correct).toBe(true);
    expect(result.correctAnswer).toBe(formatCorrectAnswer(choiceQuiz));
    expect(result.event.id).toBe("learn-root-1");
    expect(result.event.articleId).toBe("a-root");
    expect(result.event.kind).toBe("review");
    expect(result.event.level).toBe(2);
    expect(new Date(result.event.dueAt).getTime() - NOW.getTime()).toBe(
      3 * DAY_MS,
    );
    expect(result.nextDueAt).toBe(result.event.dueAt);
    expect(result.attempt.at).toBe(NOW.toISOString());
    expect(result.attempt.quizId).toBe(root.id);
    expect(result.attempt.rootQuizId).toBe(root.id);
    expect(result.attempt.articleId).toBe("a-root");
    expect(result.attempt.correct).toBe(true);
    expect(result.attempt.score).toBe(100);
    expect(result.attempt.reason).toBe(choiceQuiz.explanation.correct);
  });

  it("子問題に不正解（level2）→ learn-root・1日後due・score0・reasonは解説correct", () => {
    const root = makeEntry("root-1", "a-root");
    const child = makeEntry("child-1", "a-child", {
      parentQuizId: root.id,
      origin: "transfer",
    });
    const result = createObjectiveAttempt({
      rootQuizId: root.id,
      rootArticleId: root.articleId,
      displayQuiz: child,
      response: { mode: "choice", optionId: "o1" },
      currentLevel: 2,
      now: NOW,
    });

    expect(result.correct).toBe(false);
    expect(result.correctAnswer).toBe(formatCorrectAnswer(choiceQuiz));
    expect(result.event.id).toBe(`learn-${root.id}`);
    expect(result.event.articleId).toBe(root.articleId);
    expect(result.event.level).toBe(1);
    expect(new Date(result.event.dueAt).getTime() - NOW.getTime()).toBe(DAY_MS);
    expect(result.nextDueAt).toBe(result.event.dueAt);
    expect(result.attempt.quizId).toBe(child.id);
    expect(result.attempt.articleId).toBe(child.articleId);
    expect(result.attempt.rootQuizId).toBe(root.id);
    expect(result.attempt.correct).toBe(false);
    expect(result.attempt.score).toBe(0);
    expect(result.attempt.reason).toBe(choiceQuiz.explanation.correct);
    expect(result.attempt.at).toBe(NOW.toISOString());
  });

  it("fetch/APIを一切呼ばない", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const root = makeEntry("root-1", "a-root");
      createObjectiveAttempt({
        rootQuizId: root.id,
        rootArticleId: root.articleId,
        displayQuiz: root,
        response: { mode: "choice", optionId: "o2" },
        currentLevel: 1,
        now: NOW,
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("review-queue", () => {
  const root = makeEntry("root-1", "a-root");
  const child = makeEntry("child-1", "a-child", {
    parentQuizId: root.id,
    origin: "transfer",
  });
  const other = makeEntry("root-2", "a-other");
  const legacy: QuizEntry = {
    id: "legacy-1",
    articleId: "a-legacy",
    type: "short",
    question: "旧問題",
    answer: "答え",
  };
  const quizById = new Map<string, QuizEntry>([
    [root.id, root],
    [child.id, child],
    [other.id, other],
    [legacy.id, legacy],
  ]);

  it("rootQuizzesは子問題（parentQuizIdあり）を除外し順序を保つ", () => {
    expect(rootQuizzes([root, child, other, legacy]).map((q) => q.id)).toEqual([
      root.id,
      other.id,
      legacy.id,
    ]);
  });

  it("rootQuizIdForAttemptはrootQuizId優先、旧試行はquizIdの親子からフォールバック", () => {
    expect(
      rootQuizIdForAttempt(
        { quizId: child.id, rootQuizId: other.id },
        quizById,
      ),
    ).toBe(other.id);
    expect(rootQuizIdForAttempt({ quizId: child.id }, quizById)).toBe(root.id);
    expect(rootQuizIdForAttempt({ quizId: root.id }, quizById)).toBe(root.id);
    expect(rootQuizIdForAttempt({ quizId: legacy.id }, quizById)).toBe(
      legacy.id,
    );
    expect(rootQuizIdForAttempt({ quizId: "missing" }, quizById)).toBe(
      "missing",
    );
    expect(
      rootQuizIdForAttempt({ quizId: child.id, rootQuizId: "" }, quizById),
    ).toBe(root.id);
  });

  it("attemptsForRootはルート自身と全子問題の試行を返す", () => {
    const attempts: AttemptEntry[] = [
      makeAttempt("a-root", root.id, "2026-12-24T01:00:00.000Z"),
      makeAttempt("a-child", child.id, "2026-12-24T02:00:00.000Z", {
        rootQuizId: root.id,
      }),
      makeAttempt("a-child-legacy", child.id, "2026-12-24T03:00:00.000Z"),
      makeAttempt("a-other", other.id, "2026-12-24T04:00:00.000Z"),
      makeAttempt("a-other-child", child.id, "2026-12-24T05:00:00.000Z", {
        rootQuizId: other.id,
      }),
    ];

    expect(
      attemptsForRoot(root.id, attempts, quizById).map((a) => a.id),
    ).toEqual(["a-root", "a-child", "a-child-legacy"]);
    expect(
      attemptsForRoot(other.id, attempts, quizById).map((a) => a.id),
    ).toEqual(["a-other", "a-other-child"]);
    expect(attemptsForRoot("missing", attempts, quizById)).toEqual([]);
  });

  it("latestAttemptForRootは最新の1件を返し、なければnull", () => {
    const attempts: AttemptEntry[] = [
      makeAttempt("old", root.id, "2026-12-24T01:00:00.000Z"),
      makeAttempt("other", other.id, "2026-12-24T05:00:00.000Z"),
      makeAttempt("latest", child.id, "2026-12-24T03:00:00.000Z", {
        rootQuizId: root.id,
      }),
      makeAttempt("middle", root.id, "2026-12-24T02:00:00.000Z"),
    ];

    expect(latestAttemptForRoot(root.id, attempts, quizById)?.id).toBe(
      "latest",
    );
    expect(latestAttemptForRoot("missing", attempts, quizById)).toBeNull();
  });
});
