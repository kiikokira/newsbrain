/**
 * 復習時の転用問題選択（クライアント安全・純粋関数）。
 * 設計書§5.6の順序: 既存子 → 別記事の既存ルート複製 → 転用API候補。
 * ルートの試行判定は Task 5 の review-queue ヘルパーを再利用する。
 */
import type { AttemptEntry, QuizEntry } from "./db";
import { ObjectiveQuizSchema, type ObjectiveQuiz } from "./schemas";
import { formatCorrectAnswer } from "./objective-grading";
import { skillForFormat } from "./objective-quiz";
import { attemptsForRoot, latestAttemptForRoot } from "./review-queue";

/** 転用候補の記事（保存済み記事の要約・要点・抜粋のみ。全文は持たない）。 */
export type TransferArticle = {
  id: string;
  title: string;
  savedAt?: string;
  summary?: string;
  points?: string[];
  excerpt?: string[];
};

const MAX_TRANSFER_CANDIDATES = 3;
const MAX_TRANSFER_TEXT_CHARS = 1500;

/** 転用問題を用意できないときに表示するフォールバック文言（設計書§5.6）。 */
export const TRANSFER_FALLBACK_REASON =
  "別記事の類題を用意できないため、元の問題で復習します";

/** objective問題（有効なpayloadを持つ）かどうかを判定する型ガード。 */
export function isObjectiveQuiz(
  quiz: QuizEntry | null | undefined,
): quiz is QuizEntry & { type: "objective"; payload: ObjectiveQuiz } {
  if (!quiz || quiz.type !== "objective" || !quiz.payload) return false;
  return ObjectiveQuizSchema.safeParse(quiz.payload).success;
}

/**
 * 復習時に転用問題へ差し替えるべきか。
 * ルート自身と子問題の試行をまとめた最新が不正解のときだけtrue。
 */
export function shouldTransferOnReview(
  rootId: string,
  attempts: AttemptEntry[],
  quizById: Map<string, QuizEntry>,
): boolean {
  const latest = latestAttemptForRoot(rootId, attempts, quizById);
  return latest !== null && latest.correct === false;
}

/**
 * このルートに紐づく既存子問題を返す。
 * 未解答の子を優先し、全員解答済みなら最終試行が最も古い子を返す。
 */
export function pickExistingChild(
  root: QuizEntry,
  quizzes: QuizEntry[],
  attempts: AttemptEntry[],
): QuizEntry | null {
  const children = quizzes.filter((quiz) => quiz.parentQuizId === root.id);
  if (children.length === 0) return null;

  const latestByChild = new Map<string, number>();
  for (const attempt of attempts) {
    const parsed = Date.parse(attempt.at);
    const time = Number.isNaN(parsed) ? -Infinity : parsed;
    const prev = latestByChild.get(attempt.quizId);
    if (prev === undefined || time > prev) {
      latestByChild.set(attempt.quizId, time);
    }
  }

  const unattempted = children.find((child) => !latestByChild.has(child.id));
  if (unattempted) return unattempted;

  let oldest = children[0];
  let oldestTime = latestByChild.get(oldest.id) ?? -Infinity;
  for (const child of children.slice(1)) {
    const time = latestByChild.get(child.id) ?? -Infinity;
    if (time < oldestTime) {
      oldest = child;
      oldestTime = time;
    }
  }
  return oldest;
}

/**
 * 同format・別記事・同promptでないobjectiveルートを再利用候補として返す。
 * 子問題は対象外。未解答のルートを優先する。
 */
export function pickReusableRoot(
  root: QuizEntry,
  quizzes: QuizEntry[],
  attempts: AttemptEntry[],
): QuizEntry | null {
  if (!isObjectiveQuiz(root)) return null;
  const format = root.payload.format;
  const prompt = root.payload.prompt.trim();
  const quizById = new Map<string, QuizEntry>();
  for (const quiz of quizzes) quizById.set(quiz.id, quiz);

  const candidates: { quiz: QuizEntry; attempted: boolean }[] = [];
  for (const quiz of quizzes) {
    if (quiz.id === root.id) continue;
    if (!isObjectiveQuiz(quiz)) continue;
    if (quiz.parentQuizId !== undefined && quiz.parentQuizId !== "") continue;
    if (quiz.articleId === root.articleId) continue;
    if (quiz.payload.format !== format) continue;
    if (quiz.payload.prompt.trim() === prompt) continue;
    candidates.push({
      quiz,
      attempted: attemptsForRoot(quiz.id, attempts, quizById).length > 0,
    });
  }
  const unattempted = candidates.find((candidate) => !candidate.attempted);
  if (unattempted) return unattempted.quiz;
  return candidates[0]?.quiz ?? null;
}

function savedAtTime(article: TransferArticle): number {
  if (!article.savedAt) return -Infinity;
  const parsed = Date.parse(article.savedAt);
  return Number.isNaN(parsed) ? -Infinity : parsed;
}

/** 要約・要点・抜粋を連結して1500字以内の候補テキストにする（空なら空文字）。 */
function transferText(article: TransferArticle): string {
  const parts: string[] = [];
  const summary = article.summary?.trim();
  if (summary) parts.push(summary);
  for (const point of article.points ?? []) {
    const trimmed = point.trim();
    if (trimmed) parts.push(trimmed);
  }
  for (const excerpt of article.excerpt ?? []) {
    const trimmed = excerpt.trim();
    if (trimmed) parts.push(trimmed);
  }
  return parts.join("\n\n").slice(0, MAX_TRANSFER_TEXT_CHARS);
}

/**
 * 転用APIへ渡す候補記事を最大3件（既定）作る。
 * 元記事と内容が空の記事を除外し、savedAt降順でidをc1..とする。
 */
export function buildTransferCandidates(
  root: QuizEntry,
  articles: TransferArticle[],
  quizzes: QuizEntry[],
  limit: number = MAX_TRANSFER_CANDIDATES,
): { id: string; articleId: string; text: string }[] {
  const max = Math.max(0, Math.floor(limit));
  if (max === 0) return [];
  const usedArticleIds = new Set(
    quizzes
      .filter((quiz) => quiz.parentQuizId === root.id)
      .map((quiz) => quiz.articleId),
  );
  const eligible = articles
    .filter(
      (article) =>
        article.id !== root.articleId && !usedArticleIds.has(article.id),
    )
    .map((article) => ({ article, text: transferText(article) }))
    .filter((entry) => entry.text !== "")
    .sort((a, b) => {
      const ta = savedAtTime(a.article);
      const tb = savedAtTime(b.article);
      if (ta === tb) return 0;
      return tb > ta ? 1 : -1;
    });

  return eligible.slice(0, max).map((entry, index) => ({
    id: `c${index + 1}`,
    articleId: entry.article.id,
    text: entry.text,
  }));
}

function makeChildQuizId(now: Date): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.floor(Math.random() * 1e9).toString(36);
  return `quiz-${now.getTime()}-${rand}`;
}

/**
 * 転用・再利用の子問題レコードを作る（LearnEventは作らない）。
 * 保存・SRSイベントは呼び出し側の責務。
 */
export function createChildQuizRecord(input: {
  root: QuizEntry;
  targetArticleId: string;
  payload: ObjectiveQuiz;
  origin: "transfer" | "reuse";
  now?: Date;
}): QuizEntry {
  const now = input.now ?? new Date();
  const { root, targetArticleId, payload, origin } = input;
  return {
    id: makeChildQuizId(now),
    articleId: targetArticleId,
    type: "objective",
    question: payload.prompt,
    answer: formatCorrectAnswer(payload),
    format: payload.format,
    mode: payload.mode,
    skill: skillForFormat(payload.format),
    payload,
    parentQuizId: root.id,
    origin,
  };
}
