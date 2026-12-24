/**
 * 復習時に表示する問題を解決するクライアント側ヘルパー。
 * 不正解のルートだけを対象に、既存子 → 既存問題の複製 → 転用APIの順で解決し、
 * 用意できなければ元問題とフォールバック文言を返す。
 * fetch・保存は差し替え可能（テスト用）。
 */
import { db, type AttemptEntry, type QuizEntry } from "./db";
import { ObjectiveQuizSchema } from "./schemas";
import { latestAttemptForRoot } from "./review-queue";
import {
  buildTransferCandidates,
  createChildQuizRecord,
  isObjectiveQuiz,
  pickExistingChild,
  pickReusableRoot,
  TRANSFER_FALLBACK_REASON,
  type TransferArticle,
} from "./review-transfer";

export { TRANSFER_FALLBACK_REASON };

export interface ResolveReviewQuizContext {
  quizzes: QuizEntry[];
  attempts: AttemptEntry[];
  articles: TransferArticle[];
  fetchImpl?: typeof fetch;
  saveChild?: (quiz: QuizEntry) => Promise<void>;
}

export interface ResolveReviewQuizResult {
  quiz: QuizEntry;
  usedTransfer: boolean;
  fallbackReason: string | null;
}

export async function resolveReviewQuiz(
  root: QuizEntry,
  context: ResolveReviewQuizContext,
): Promise<ResolveReviewQuizResult> {
  if (!isObjectiveQuiz(root)) {
    return { quiz: root, usedTransfer: false, fallbackReason: null };
  }
  const quizById = new Map<string, QuizEntry>();
  for (const quiz of context.quizzes) quizById.set(quiz.id, quiz);
  const latest = latestAttemptForRoot(root.id, context.attempts, quizById);
  if (!latest || latest.correct) {
    return { quiz: root, usedTransfer: false, fallbackReason: null };
  }

  const fallback = (): ResolveReviewQuizResult => ({
    quiz: root,
    usedTransfer: false,
    fallbackReason: TRANSFER_FALLBACK_REASON,
  });
  const toChild = (quiz: QuizEntry): ResolveReviewQuizResult => ({
    quiz,
    usedTransfer: true,
    fallbackReason: null,
  });
  const format = root.format ?? root.payload.format;
  const saveChild =
    context.saveChild ??
    (async (quiz: QuizEntry): Promise<void> => {
      await db.quizzes.put(quiz);
    });

  try {
    const existingChild = pickExistingChild(
      root,
      context.quizzes,
      context.attempts,
    );
    if (existingChild) return toChild(existingChild);

    const reusable = pickReusableRoot(root, context.quizzes, context.attempts);
    if (reusable && isObjectiveQuiz(reusable)) {
      const child = createChildQuizRecord({
        root,
        targetArticleId: reusable.articleId,
        payload: reusable.payload,
        origin: "reuse",
      });
      await saveChild(child);
      return toChild(child);
    }

    const candidates = buildTransferCandidates(
      root,
      context.articles,
      context.quizzes,
    );
    if (candidates.length === 0) return fallback();

    const fetcher = context.fetchImpl ?? fetch;
    const res = await fetcher("/api/analyze/transfer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        format,
        sourceQuestion: root.question,
        candidates: candidates.map(({ id, text }) => ({ id, text })),
      }),
    });
    if (!res.ok) return fallback();

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      return fallback();
    }
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return fallback();
    }
    const record = data as Record<string, unknown>;
    if (typeof record.candidateId !== "string") return fallback();
    const candidate = candidates.find((c) => c.id === record.candidateId);
    if (!candidate) return fallback();

    const parsed = ObjectiveQuizSchema.safeParse(record.question);
    if (!parsed.success) return fallback();
    if (parsed.data.format !== format) return fallback();

    const child = createChildQuizRecord({
      root,
      targetArticleId: candidate.articleId,
      payload: parsed.data,
      origin: "transfer",
    });
    await saveChild(child);
    return toChild(child);
  } catch {
    return fallback();
  }
}
