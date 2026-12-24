/**
 * objective問題のプログラム採点とAttempt/LearnEvent生成（クライアント安全）。
 * fetch/APIは一切呼ばず、gradeObjectiveAnswerと既存SRS関数だけを使う。
 */
import type { AttemptEntry, LearnEvent, QuizEntry } from "./db";
import type { ObjectiveQuiz } from "./schemas";
import {
  gradeObjectiveAnswer,
  type ObjectiveResponse,
} from "./objective-grading";
import { nextLevel, nextReview } from "./srs";

export interface CreateObjectiveAttemptInput {
  rootQuizId: string;
  rootArticleId: string;
  displayQuiz: QuizEntry & { type: "objective"; payload: ObjectiveQuiz };
  response: ObjectiveResponse;
  currentLevel: number;
  now?: Date;
}

export interface CreateObjectiveAttemptResult {
  attempt: AttemptEntry;
  event: LearnEvent;
  correct: boolean;
  correctAnswer: string;
  nextDueAt: string;
}

/** objective回答を採点し、保存用のAttemptEntryとルートSRSのLearnEventを作る。 */
export function createObjectiveAttempt(
  input: CreateObjectiveAttemptInput,
): CreateObjectiveAttemptResult {
  const now = input.now ?? new Date();
  const payload = input.displayQuiz.payload;
  const { correct, correctAnswer } = gradeObjectiveAnswer(
    payload,
    input.response,
  );
  const level = nextLevel(input.currentLevel, correct);
  const dueAt = nextReview(now, input.currentLevel, correct).toISOString();
  const at = now.toISOString();
  const attempt: AttemptEntry = {
    id: `attempt-${now.getTime()}-${Math.random().toString(36).slice(2, 10)}`,
    quizId: input.displayQuiz.id,
    articleId: input.displayQuiz.articleId,
    correct,
    score: correct ? 100 : 0,
    reason: payload.explanation.correct,
    at,
    rootQuizId: input.rootQuizId,
  };
  const event: LearnEvent = {
    id: `learn-${input.rootQuizId}`,
    articleId: input.rootArticleId,
    kind: "review",
    dueAt,
    level,
  };
  return { attempt, event, correct, correctAnswer, nextDueAt: dueAt };
}
