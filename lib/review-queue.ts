/**
 * 復習キューのルート問題判定（クライアント安全・純粋関数）。
 * 子問題（parentQuizIdあり）はSRS・キュー上はルート問題へ紐づける。
 */
import type { AttemptEntry, QuizEntry } from "./db";

/** ルート問題（parentQuizIdが無いもの）だけを順序維持で返す。 */
export function rootQuizzes(quizzes: QuizEntry[]): QuizEntry[] {
  return quizzes.filter(
    (quiz) => quiz.parentQuizId === undefined || quiz.parentQuizId === "",
  );
}

/**
 * 試行が属するルート問題ID。
 * 新規objective試行は rootQuizId を優先し、旧試行は quizId の親子からフォールバックする。
 */
export function rootQuizIdForAttempt(
  attempt: Pick<AttemptEntry, "quizId" | "rootQuizId">,
  quizById: Map<string, QuizEntry>,
): string {
  if (typeof attempt.rootQuizId === "string" && attempt.rootQuizId !== "") {
    return attempt.rootQuizId;
  }
  const quiz = quizById.get(attempt.quizId);
  const parent = quiz?.parentQuizId;
  if (typeof parent === "string" && parent !== "") return parent;
  return attempt.quizId;
}

/** ルート自身と全子問題への試行を返す。 */
export function attemptsForRoot(
  rootId: string,
  attempts: AttemptEntry[],
  quizById: Map<string, QuizEntry>,
): AttemptEntry[] {
  return attempts.filter(
    (attempt) => rootQuizIdForAttempt(attempt, quizById) === rootId,
  );
}

/** ルートに属する最新の試行1件（無ければnull）。 */
export function latestAttemptForRoot(
  rootId: string,
  attempts: AttemptEntry[],
  quizById: Map<string, QuizEntry>,
): AttemptEntry | null {
  let latest: AttemptEntry | null = null;
  let latestTime = -Infinity;
  for (const attempt of attempts) {
    if (rootQuizIdForAttempt(attempt, quizById) !== rootId) continue;
    const time = Date.parse(attempt.at);
    const comparable = Number.isNaN(time) ? -Infinity : time;
    if (latest === null || comparable >= latestTime) {
      latest = attempt;
      latestTime = comparable;
    }
  }
  return latest;
}
