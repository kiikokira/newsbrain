"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  db,
  type AttemptEntry,
  type LearnEvent,
  type QuizEntry,
} from "../../lib/db";
import {
  GRADE_PASS_SCORE,
  accuracyExcludingHold,
  gradeStrict,
  holdDueAt,
  isHoldAttempt,
  nextLevel,
  nextReview,
} from "../../lib/srs";
import { axesForKind } from "../../lib/essay";
import {
  advanceAfterAnswer,
  advanceAfterSkip,
  buildDueIds,
  getCurrentId,
  getProgress,
  initSession,
  isSessionComplete,
  type ReviewSession,
} from "../../lib/review-session";
import {
  ESSAY_KINDS,
  KnowledgeSchema,
  ObjectiveQuizSchema,
  type EssayKind,
  type ObjectiveFeedback as PersonalFeedbackData,
  type ObjectiveQuiz,
} from "../../lib/schemas";
import ObjectiveQuestion from "../../components/ObjectiveQuestion";
import ObjectiveFeedback from "../../components/ObjectiveFeedback";
import {
  isObjectiveResponseComplete,
  type ObjectiveResponse,
} from "../../lib/objective-grading";
import {
  formatLabel,
  skillForFormat,
  skillLabel,
} from "../../lib/objective-quiz";
import { createObjectiveAttempt } from "../../lib/objective-attempts";
import {
  OBJECTIVE_FEEDBACK_ERROR_FALLBACK,
  buildFeedbackSourceContext,
  fetchObjectiveFeedback,
} from "../../lib/objective-feedback-client";
import {
  attemptsForRoot,
  rootQuizzes,
} from "../../lib/review-queue";
import {
  resolveReviewQuiz,
  TRANSFER_FALLBACK_REASON,
} from "../../lib/review-transfer-client";

interface ArticleLite {
  id: string;
  title: string;
  savedAt: string;
  category?: string;
  excerpt: string[];
  summary?: string;
  points?: string[];
}

interface ResolvedReviewDisplay {
  key: string;
  rootId: string;
  quiz: QuizEntry;
  usedTransfer: boolean;
  fallbackReason: string | null;
}

interface OldGradeResult {
  kind: "old";
  correct: boolean;
  score: number;
  reason: string;
  nextDueAt: string;
  strictFallback: boolean;
}

interface EssayAxisScore {
  axis: string;
  score: number;
  reason: string;
  quote?: string;
}

interface EssayGradeResult {
  kind: "essay";
  total: number;
  max: number;
  pass: boolean;
  axisScores: EssayAxisScore[];
  strengths: string;
  improvements: string;
  howToImprove: string;
  deeper: string;
  improvedExample: string;
  confidence: "high" | "medium" | "low";
  hold: boolean;
  holdReason?: string;
  nextDueAt: string;
}

interface ObjectiveGradeResult {
  kind: "objective";
  displayQuiz: QuizEntry & { type: "objective"; payload: ObjectiveQuiz };
  payload: ObjectiveQuiz;
  response: ObjectiveResponse;
  correct: boolean;
  correctAnswer: string;
  nextDueAt: string;
}

type GradeResult = OldGradeResult | EssayGradeResult | ObjectiveGradeResult;

type PersonalFeedbackState =
  | { status: "loading" }
  | { status: "ready"; data: PersonalFeedbackData }
  | { status: "error"; message: string };

/** objectiveカードの構造化payloadを検証して返す（旧カードはnull）。 */
function objectivePayload(quiz: QuizEntry): ObjectiveQuiz | null {
  if (quiz.type !== "objective" || !quiz.payload) return null;
  const parsed = ObjectiveQuizSchema.safeParse(quiz.payload);
  return parsed.success ? parsed.data : null;
}

function objectiveSkill(quiz: QuizEntry, payload: ObjectiveQuiz | null): string {
  if (typeof quiz.skill === "string" && quiz.skill !== "") return quiz.skill;
  return payload ? skillForFormat(payload.format) : "";
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ja-JP");
  } catch {
    return iso;
  }
}

function typeLabel(type: string): string {
  if (type === "choice") return "4択";
  if (type === "truefalse") return "○×";
  if (type === "short") return "記述";
  return type;
}

/** essay種別バッジ（問題発見／多角分析／解決策）。旧バッジは旧typeのみ残す。 */
function essayKindLabel(kind: string | undefined): string {
  if (kind === "discovery") return "問題発見";
  if (kind === "analysis") return "多角分析";
  if (kind === "proposal") return "解決策";
  return "小論文";
}

function isEssayKind(value: unknown): value is EssayKind {
  return (
    typeof value === "string" &&
    (ESSAY_KINDS as readonly string[]).includes(value)
  );
}

/** essayカード判定（type:"essay"＋kind付き。旧カードは旧表示のまま）。 */
function isEssayQuiz(quiz: QuizEntry): boolean {
  return quiz.type === "essay" && isEssayKind(quiz.kind);
}

function axisLabel(axis: string): string {
  if (axis === "essence") return "本質把握";
  if (axis === "logic") return "論理";
  if (axis === "multi") return "多角視点";
  if (axis === "originality") return "発想";
  if (axis === "evidence") return "具体性・根拠";
  if (axis === "solution") return "解決策の質";
  return axis;
}

function confidenceLabel(confidence: string): string {
  if (confidence === "high") return "高";
  if (confidence === "medium") return "中";
  if (confidence === "low") return "低";
  return confidence;
}

export default function ReviewPage() {
  const [quizzes, setQuizzes] = useState<QuizEntry[]>([]);
  const [attempts, setAttempts] = useState<AttemptEntry[]>([]);
  const [events, setEvents] = useState<LearnEvent[]>([]);
  const [articles, setArticles] = useState<ArticleLite[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [objectiveResponses, setObjectiveResponses] = useState<
    Record<string, ObjectiveResponse | null>
  >({});
  const [results, setResults] = useState<Record<string, GradeResult>>({});
  const [personalFeedback, setPersonalFeedback] = useState<
    Record<string, PersonalFeedbackState>
  >({});
  const [grading, setGrading] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [resolvedDisplay, setResolvedDisplay] =
    useState<ResolvedReviewDisplay | null>(null);
  const resolvingRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const activeResolutionKeyRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const [qs, as, es, arts] = await Promise.all([
        db.quizzes.toArray(),
        db.attempts.orderBy("at").toArray(),
        db.learnEvents.toArray(),
        db.articles.toArray(),
      ]);
      setQuizzes(qs);
      setAttempts(as);
      setEvents(es);
      setArticles(
        arts.map((a) => ({
          id: a.id,
          title: a.title,
          savedAt: a.savedAt,
          category: a.category,
          excerpt: a.excerpt ?? [],
          summary: a.summary,
          points: a.points,
        })),
      );
    } catch {
      setNotice("復習データを読み込めませんでした。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const articleById = useMemo(() => {
    const map = new Map<string, ArticleLite>();
    for (const a of articles) map.set(a.id, a);
    return map;
  }, [articles]);

  const quizById = useMemo(() => {
    const map = new Map<string, QuizEntry>();
    for (const q of quizzes) map.set(q.id, q);
    return map;
  }, [quizzes]);

  const roots = useMemo(() => rootQuizzes(quizzes), [quizzes]);

  const eventByQuizId = useMemo(() => {
    const map = new Map<string, LearnEvent>();
    for (const e of events) {
      // learnEventsは id=`learn-${quizId}` で1問ずつ管理する
      const quizId = e.id.startsWith("learn-") ? e.id.slice("learn-".length) : e.articleId;
      if (!map.has(quizId)) map.set(quizId, e);
    }
    return map;
  }, [events]);

  const stats = useMemo(() => {
    // 保留（hold:true）は正答率・苦手分野から除外する（correct値に依存しない）。
    const scored = attempts.filter((a) => !isHoldAttempt(a));
    const total = scored.length;
    const correct = scored.filter((a) => a.correct).length;
    const accuracy = accuracyExcludingHold(attempts);
    const now = Date.now();
    let due = 0;
    for (const q of roots) {
      const ev = eventByQuizId.get(q.id);
      const attempted = attemptsForRoot(q.id, attempts, quizById).length > 0;
      if (!ev || new Date(ev.dueAt).getTime() <= now || !attempted) {
        due += 1;
      }
    }
    // 苦手分野: 記事ごとの正答率が低い順に最大3件（保留は除外）
    const byArticle = new Map<string, { total: number; correct: number }>();
    for (const a of scored) {
      const entry = byArticle.get(a.articleId) ?? { total: 0, correct: 0 };
      entry.total += 1;
      if (a.correct) entry.correct += 1;
      byArticle.set(a.articleId, entry);
    }
    const weak = [...byArticle.entries()]
      .map(([articleId, v]) => ({
        articleId,
        title: articleById.get(articleId)?.title ?? articleId,
        category: articleById.get(articleId)?.category,
        total: v.total,
        rate: Math.round((v.correct / v.total) * 100),
      }))
      .sort((a, b) => a.rate - b.rate || b.total - a.total)
      .slice(0, 3);
    return { total, correct, accuracy, due, weak };
  }, [attempts, roots, eventByQuizId, articleById, quizById]);

  const queue = useMemo(() => {
    const now = Date.now();
    const withDue = roots.map((q) => {
      const ev = eventByQuizId.get(q.id);
      const attempted = attemptsForRoot(q.id, attempts, quizById).length > 0;
      const due = !ev || new Date(ev.dueAt).getTime() <= now || !attempted;
      return { quiz: q, event: ev ?? null, due };
    });
    return withDue.sort((a, b) => Number(b.due) - Number(a.due));
  }, [roots, eventByQuizId, attempts, quizById]);

  const dueIds = useMemo(
    () => buildDueIds(queue.map(({ quiz, due }) => ({ id: quiz.id, due }))),
    [queue],
  );
  const [session, setSession] = useState<ReviewSession | null>(null);
  useEffect(() => {
    if (!loading && session === null) {
      setSession(initSession(dueIds));
    }
  }, [loading, session, dueIds]);
  const currentId = session ? getCurrentId(session) : null;
  const current = currentId
    ? (queue.find((q) => q.quiz.id === currentId) ?? null)
    : null;
  const progress = session ? getProgress(session) : null;
  const complete = session ? isSessionComplete(session) : false;
  const currentQuiz = current?.quiz ?? null;
  const currentEvent = current?.event ?? null;
  const currentDue = current?.due ?? false;
  const currentResult = currentQuiz ? results[currentQuiz.id] : undefined;
  const currentPersonalFeedback = currentQuiz
    ? personalFeedback[currentQuiz.id]
    : undefined;
  const currentIsObjective = currentQuiz
    ? objectivePayload(currentQuiz) !== null
    : false;
  const sessionPosition = session
    ? session.firstIndex < session.order.length
      ? `first:${session.firstIndex}`
      : `second:${session.secondIndex}`
    : null;
  const resolutionKey =
    currentId && sessionPosition ? `${currentId}@${sessionPosition}` : null;
  activeResolutionKeyRef.current = resolutionKey;

  useEffect(() => {
    if (loading || !currentQuiz || !resolutionKey || !currentIsObjective) {
      resolvingRef.current = null;
      setResolvedDisplay(null);
      return;
    }
    if (resolvedDisplay?.key === resolutionKey) return;
    if (resolvingRef.current === resolutionKey) return;
    resolvingRef.current = resolutionKey;
    const isCurrent = () =>
      mountedRef.current && activeResolutionKeyRef.current === resolutionKey;
    void resolveReviewQuiz(currentQuiz, {
      quizzes,
      attempts,
      articles,
    })
      .then((result) => {
        if (result.usedTransfer && result.quiz.id !== currentQuiz.id) {
          const savedChild = result.quiz;
          setQuizzes((prev) =>
            prev.some((q) => q.id === savedChild.id)
              ? prev
              : [...prev, savedChild],
          );
        }
        if (!isCurrent()) return;
        setResolvedDisplay({
          key: resolutionKey,
          rootId: currentQuiz.id,
          quiz: result.quiz,
          usedTransfer: result.usedTransfer,
          fallbackReason: result.fallbackReason,
        });
        setNotice(result.fallbackReason);
      })
      .catch(() => {
        if (!isCurrent()) return;
        setResolvedDisplay({
          key: resolutionKey,
          rootId: currentQuiz.id,
          quiz: currentQuiz,
          usedTransfer: false,
          fallbackReason: TRANSFER_FALLBACK_REASON,
        });
        setNotice(TRANSFER_FALLBACK_REASON);
      })
      .finally(() => {
        if (resolvingRef.current === resolutionKey) {
          resolvingRef.current = null;
        }
      });
  }, [
    loading,
    currentQuiz,
    currentIsObjective,
    resolutionKey,
    quizzes,
    attempts,
    articles,
    resolvedDisplay?.key,
  ]);

  const displayResolution =
    resolvedDisplay &&
    resolutionKey &&
    resolvedDisplay.key === resolutionKey &&
    resolvedDisplay.rootId === currentQuiz?.id
      ? resolvedDisplay
      : null;
  const resolving = Boolean(
    currentQuiz && currentIsObjective && resolutionKey && !displayResolution,
  );
  const displayQuiz = currentQuiz
    ? currentIsObjective
      ? (displayResolution?.quiz ?? currentQuiz)
      : currentQuiz
    : null;
  const displayObjectivePayload = displayQuiz
    ? objectivePayload(displayQuiz)
    : null;
  const currentObjectiveResponse = currentQuiz
    ? (objectiveResponses[currentQuiz.id] ?? null)
    : null;
  const objectiveComplete = displayObjectivePayload
    ? isObjectiveResponseComplete(
        displayObjectivePayload,
        currentObjectiveResponse,
      )
    : true;
  const currentObjectiveSkill = displayQuiz
    ? objectiveSkill(displayQuiz, displayObjectivePayload)
    : "";
  const currentArticle = currentQuiz
    ? (articleById.get(currentQuiz.articleId) ?? null)
    : null;
  const displayArticle = displayQuiz
    ? (articleById.get(displayQuiz.articleId) ?? null)
    : null;
  const isChildDisplay = Boolean(
    displayResolution?.usedTransfer &&
      displayQuiz &&
      currentQuiz &&
      displayQuiz.id !== currentQuiz.id,
  );
  const progressPercent =
    progress && progress.total > 0
      ? Math.round((progress.answered / progress.total) * 100)
      : 0;
  const completedNextDue =
    progress && progress.total > 0
      ? Object.values(results)
          .map((r) => r.nextDueAt)
          .filter((v) => typeof v === "string" && v !== "")
          .sort()[0] ?? null
      : null;

  async function gradeWithServer(
    answer: string,
    quiz: QuizEntry,
  ): Promise<{ score: number; reason: string }> {
    const res = await fetch("/api/analyze/grade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        answer,
        rubric: quiz.answer,
        question: quiz.question,
      }),
    });
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const message =
        typeof data === "object" && data !== null && "message" in data
          ? String((data as { message: unknown }).message)
          : "確認できない";
      throw new Error(message);
    }
    const score =
      typeof data === "object" && data !== null && "score" in data
        ? Number((data as { score: unknown }).score)
        : NaN;
    const reason =
      typeof data === "object" && data !== null && "reason" in data
        ? String((data as { reason: unknown }).reason)
        : "";
    if (!Number.isFinite(score)) throw new Error("確認できない");
    return { score, reason };
  }

interface EssayGradeResponse {
  total: number;
  max: number;
  pass: boolean;
  axisScores: EssayAxisScore[];
  strengths: string;
  improvements: string;
  howToImprove: string;
  deeper: string;
  improvedExample: string;
  confidence: "high" | "medium" | "low";
  hold: boolean;
  holdReason?: string;
}

/**
 * essay採点（draft→synthの2 calls）。厳密一致でもAI採点する。
 * 通信失敗時はthrowし、呼び出し側はattemptを書かない。
 */
async function gradeEssayWithServer(
  answer: string,
  quiz: QuizEntry,
  excerpt: string,
): Promise<EssayGradeResponse> {
  const kind = quiz.kind as EssayKind;
  const axes =
    Array.isArray(quiz.axes) && quiz.axes.length >= 3 && quiz.axes.length <= 4
      ? quiz.axes
      : axesForKind(kind);
  const res = await fetch("/api/analyze/grade", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "essay",
      answer: answer.slice(0, 2000),
      question: quiz.question,
      kind,
      axes,
      rubricHints: quiz.rubricHints ?? {},
      excerpt,
    }),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      typeof data === "object" && data !== null && "message" in data
        ? String((data as { message: unknown }).message)
        : "確認できない";
    throw new Error(message);
  }
  const o = (
    typeof data === "object" && data !== null
      ? data
      : {}
  ) as Record<string, unknown>;
  const total = Number(o.total);
  const max = Number(o.max);
  if (!Number.isFinite(total) || !Number.isFinite(max) || !Array.isArray(o.axisScores)) {
    throw new Error("確認できない");
  }
  const axisScores: EssayAxisScore[] = (o.axisScores as unknown[]).map((s) => {
    const r = (
      typeof s === "object" && s !== null ? s : {}
    ) as Record<string, unknown>;
    return {
      axis: String(r.axis ?? ""),
      score: Number(r.score ?? 0),
      reason: String(r.reason ?? ""),
      ...(typeof r.quote === "string" && r.quote !== "" ? { quote: r.quote } : {}),
    };
  });
  const confidence =
    o.confidence === "high" || o.confidence === "medium" || o.confidence === "low"
      ? o.confidence
      : "medium";
  return {
    total,
    max,
    pass: o.pass === true,
    axisScores,
    strengths: String(o.strengths ?? ""),
    improvements: String(o.improvements ?? ""),
    howToImprove: String(o.howToImprove ?? ""),
    deeper: String(o.deeper ?? ""),
    improvedExample: String(o.improvedExample ?? ""),
    confidence,
    hold: o.hold === true,
    ...(typeof o.holdReason === "string" && o.holdReason !== ""
      ? { holdReason: o.holdReason }
      : {}),
  };
}

/**
 * 知識自動蓄積のfire-and-forget呼出し＋Dexie保存。
 * 要点（回答要点≤400字）＋抜粋＋要約のみ送信（回答全文・記事全文の再送なし）。
 * 失敗時は黙って捨てる（復習の採点結果に影響させない）。
 */
async function saveKnowledgeForArticle(
  article: ArticleLite,
  answer: string,
): Promise<void> {
  const excerpt = (article.excerpt ?? []).join("\n").trim();
  const summary = (article.summary ?? "").trim();
  const points = (article.points ?? []).filter((p) => p.trim() !== "");
  const answerPoints = answer.trim().slice(0, 400);
  if (excerpt === "" || summary === "" || points.length === 0 || answerPoints === "") {
    return;
  }
  const res = await fetch("/api/analyze/knowledge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ excerpt, summary, points, answerPoints }),
  });
  if (!res.ok) return;
  const data: unknown = await res.json().catch(() => null);
  const parsed = KnowledgeSchema.safeParse(data);
  if (!parsed.success) return;
  await db.essayKnowledge.put({
    id: `knowledge-${article.id}`,
    articleId: article.id,
    ...parsed.data,
    updatedAt: new Date().toISOString(),
  });
}

  async function handleEssayAnswer(quiz: QuizEntry, answer: string) {
    setGrading((prev) => ({ ...prev, [quiz.id]: true }));
    setNotice(null);
    try {
      const article = articleById.get(quiz.articleId);
      const excerpt = (article?.excerpt ?? []).join("\n");
      let graded: EssayGradeResponse;
      try {
        graded = await gradeEssayWithServer(answer, quiz, excerpt);
      } catch {
        // 通信完全失敗時は attempt を書かない
        setNotice("採点できませんでした。もう一度お試しください。");
        return;
      }
      const hold = graded.hold;
      const pass = graded.pass;
      const currentLevel = eventByQuizId.get(quiz.id)?.level ?? 1;
      // 保留時はlevel不変・due翌日据置。合格／不合格は従来通りSRSを進める。
      const level = hold ? currentLevel : nextLevel(currentLevel, pass);
      const dueAt = (
        hold ? holdDueAt(new Date()) : nextReview(new Date(), currentLevel, pass)
      ).toISOString();
      const at = new Date().toISOString();
      const scaled =
        graded.max > 0 ? Math.round((graded.total / graded.max) * 100) : 0;
      const attempt: AttemptEntry = {
        id: makeId("attempt"),
        quizId: quiz.id,
        articleId: quiz.articleId,
        correct: pass,
        score: scaled,
        reason: hold ? (graded.holdReason ?? "採点保留です。") : graded.strengths,
        at,
        hold,
        total: graded.total,
        max: graded.max,
        confidence: graded.confidence,
      };
      const event: LearnEvent = {
        id: `learn-${quiz.id}`,
        articleId: quiz.articleId,
        kind: "review",
        dueAt,
        level,
      };
      await db.transaction("rw", [db.attempts, db.learnEvents], async () => {
        await db.attempts.put(attempt);
        await db.learnEvents.put(event);
      });
      setAttempts((prev) => [...prev, attempt]);
      setEvents((prev) => {
        const rest = prev.filter((e) => e.id !== event.id);
        return [...rest, event];
      });
      setResults((prev) => ({
        ...prev,
        [quiz.id]: { kind: "essay", ...graded, nextDueAt: dueAt },
      }));
      setNotice(
        hold
          ? `採点保留です。${graded.holdReason ?? ""}次回 ${formatDate(dueAt)} に見直しましょう。`
          : pass
            ? `合格目安です（${graded.total}/${graded.max}点）。次回は ${formatDate(dueAt)} に復習します。`
            : `もう一歩です（${graded.total}/${graded.max}点）。明日もう一度復習しましょう（次回 ${formatDate(dueAt)}）。`,
      );
      if (article) {
        // 採点完了後（合格／不合格／保留、通信失敗除く）に1回だけ呼ぶ
        void saveKnowledgeForArticle(article, answer).catch(() => {});
      }
    } finally {
      setGrading((prev) => ({ ...prev, [quiz.id]: false }));
    }
  }

  function startPersonalFeedback(
    rootQuizId: string,
    displayQuiz: QuizEntry & { type: "objective"; payload: ObjectiveQuiz },
    response: ObjectiveResponse,
  ) {
    if (!mountedRef.current) return;
    const article = articleById.get(displayQuiz.articleId);
    const sourceContext = buildFeedbackSourceContext(article);
    setPersonalFeedback((prev) => ({
      ...prev,
      [rootQuizId]: { status: "loading" },
    }));
    void fetchObjectiveFeedback({
      sourceContext,
      question: displayQuiz.payload,
      response,
    })
      .then((data) => {
        if (!mountedRef.current) return;
        setPersonalFeedback((prev) => ({
          ...prev,
          [rootQuizId]: { status: "ready", data },
        }));
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setPersonalFeedback((prev) => ({
          ...prev,
          [rootQuizId]: {
            status: "error",
            message: OBJECTIVE_FEEDBACK_ERROR_FALLBACK,
          },
        }));
      });
  }

  async function handleObjectiveAnswer(
    rootQuiz: QuizEntry,
    displayQuiz: QuizEntry & { type: "objective"; payload: ObjectiveQuiz },
    response: ObjectiveResponse,
  ) {
    setGrading((prev) => ({ ...prev, [rootQuiz.id]: true }));
    setNotice(null);
    try {
      const currentLevel = eventByQuizId.get(rootQuiz.id)?.level ?? 1;
      const { attempt, event, correct, correctAnswer, nextDueAt } =
        createObjectiveAttempt({
          rootQuizId: rootQuiz.id,
          rootArticleId: rootQuiz.articleId,
          displayQuiz,
          response,
          currentLevel,
        });
      await db.transaction("rw", [db.attempts, db.learnEvents], async () => {
        await db.attempts.put(attempt);
        await db.learnEvents.put(event);
      });
      setAttempts((prev) => [...prev, attempt]);
      setEvents((prev) => {
        const rest = prev.filter((e) => e.id !== event.id);
        return [...rest, event];
      });
      setResults((prev) => ({
        ...prev,
        [rootQuiz.id]: {
          kind: "objective",
          displayQuiz,
          payload: displayQuiz.payload,
          response,
          correct,
          correctAnswer,
          nextDueAt,
        },
      }));
      setNotice(
        correct
          ? `正解です。次回は ${formatDate(nextDueAt)} に復習します。`
          : `不正解です。間違いを復習に保存しました。次回は ${formatDate(nextDueAt)} に復習します。`,
      );
      // 保存・結果表示を先に完了し、個別フィードバックは非同期で取得する
      startPersonalFeedback(rootQuiz.id, displayQuiz, response);
    } catch {
      setNotice("採点できませんでした。もう一度お試しください。");
    } finally {
      setGrading((prev) => ({ ...prev, [rootQuiz.id]: false }));
    }
  }

  async function handleAnswer(quiz: QuizEntry) {
    const shownQuiz = displayQuiz ?? quiz;
    const payload = objectivePayload(shownQuiz);
    if (payload) {
      if (resolving || shownQuiz.type !== "objective" || !shownQuiz.payload) {
        return;
      }
      const response = objectiveResponses[quiz.id] ?? null;
      if (!response || !isObjectiveResponseComplete(payload, response)) {
        setNotice("すべての項目に回答してください。");
        return;
      }
      await handleObjectiveAnswer(
        quiz,
        shownQuiz as QuizEntry & {
          type: "objective";
          payload: ObjectiveQuiz;
        },
        response,
      );
      return;
    }
    const answer = (answers[quiz.id] ?? "").trim();
    if (answer === "") {
      setNotice("解答を入力してください。");
      return;
    }
    if (isEssayQuiz(quiz)) {
      await handleEssayAnswer(quiz, answer);
      return;
    }
    setGrading((prev) => ({ ...prev, [quiz.id]: true }));
    setNotice(null);
    try {
      let correct: boolean;
      let score: number;
      let reason: string;
      let strictFallback = false;
      if (quiz.type === "choice" || quiz.type === "truefalse") {
        // 4択/○×は厳密判定
        correct = gradeStrict(answer, quiz.answer);
        score = correct ? 100 : 0;
        reason = correct
          ? "【事実】正答と一致しました。"
          : "【事実】正答と一致しませんでした。";
      } else {
        // 記述（short）はOllama採点、失敗時は厳密判定にフォールバック
        try {
          const graded = await gradeWithServer(answer, quiz);
          score = Math.max(0, Math.min(100, Math.round(graded.score)));
          reason = graded.reason || "確認できない";
          correct = score >= GRADE_PASS_SCORE;
        } catch {
          strictFallback = true;
          correct = gradeStrict(answer, quiz.answer);
          score = correct ? 100 : 0;
          reason = correct
            ? "【事実】正答と一致しました。（厳密判定による予備採点）"
            : "【事実】AI採点を利用できなかったため、厳密判定で採点しました。";
        }
      }

      const currentLevel = eventByQuizId.get(quiz.id)?.level ?? 1;
      const level = nextLevel(currentLevel, correct);
      const dueAt = nextReview(new Date(), currentLevel, correct).toISOString();
      const at = new Date().toISOString();
      const attempt: AttemptEntry = {
        id: makeId("attempt"),
        quizId: quiz.id,
        articleId: quiz.articleId,
        correct,
        score,
        reason,
        at,
      };
      const event: LearnEvent = {
        id: `learn-${quiz.id}`,
        articleId: quiz.articleId,
        kind: "review",
        dueAt,
        level,
      };
      await db.transaction("rw", [db.attempts, db.learnEvents], async () => {
        await db.attempts.put(attempt);
        await db.learnEvents.put(event);
      });
      setAttempts((prev) => [...prev, attempt]);
      setEvents((prev) => {
        const rest = prev.filter((e) => e.id !== event.id);
        return [...rest, event];
      });
      setResults((prev) => ({
        ...prev,
        [quiz.id]: { kind: "old", correct, score, reason, nextDueAt: dueAt, strictFallback },
      }));
      setNotice(
        correct
          ? `正解です。次回は ${formatDate(dueAt)} に復習します。`
          : `不正解です。明日もう一度復習しましょう（次回 ${formatDate(dueAt)}）。`,
      );
    } catch {
      setNotice("採点できませんでした。もう一度お試しください。");
    } finally {
      setGrading((prev) => ({ ...prev, [quiz.id]: false }));
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">復習</h1>

      {loading && <p className="text-sm">読み込み中…</p>}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      {!loading && (
        <div className="grid gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700 sm:grid-cols-3">
          <p>
            正答率:{" "}
            {stats.accuracy === null
              ? "まだ記録がありません"
              : `${stats.accuracy}%（${stats.correct}/${stats.total}問）`}
          </p>
          <p>未復習数: {stats.due}件</p>
          <div>
            <p>苦手分野:</p>
            {stats.weak.length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400">
                まだ記録がありません
              </p>
            ) : (
              <ul className="list-disc pl-5">
                {stats.weak.map((w) => (
                  <li key={w.articleId}>
                    {w.title}（正答率{w.rate}%・{w.total}問）
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {!loading && roots.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          まだ復習カードがありません。分析画面で記事を分析し、5問の短答式問題を保存してください。
        </p>
      ) : !loading && session && !complete && current && progress && currentQuiz && displayQuiz ? (
        <>
          <div className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
            <p>
              {progress.current} / {progress.total}問目
            </p>
            <div
              className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.answered}
            >
              <div
                className="h-full bg-slate-900 dark:bg-slate-100"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            {progress.skippedPending > 0 && (
              <p className="mt-1 text-slate-500 dark:text-slate-400">
                あとで解く残り {progress.skippedPending}件
              </p>
            )}
          </div>
          <div
            key={currentQuiz.id}
            className="rounded-lg border border-slate-200 p-4 dark:border-slate-700"
          >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full border border-slate-300 px-2 py-0.5 dark:border-slate-600">
                    {displayQuiz.type === "objective"
                      ? formatLabel(
                          displayQuiz.format ??
                            displayObjectivePayload?.format ??
                            "",
                        )
                      : displayQuiz.type === "essay"
                        ? essayKindLabel(displayQuiz.kind)
                        : typeLabel(displayQuiz.type)}
                  </span>
                  {displayQuiz.type === "objective" && (
                    <span className="rounded-full border border-slate-300 px-2 py-0.5 dark:border-slate-600">
                      {skillLabel(currentObjectiveSkill)}
                    </span>
                  )}
                  {isChildDisplay && (
                    <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900 dark:bg-sky-900 dark:text-sky-100">
                      別記事の類題
                    </span>
                  )}
                  {currentDue ? (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 dark:bg-amber-900 dark:text-amber-100">
                      復習のタイミングです
                    </span>
                  ) : (
                    currentEvent && (
                      <span className="text-slate-500 dark:text-slate-400">
                        次回 {formatDate(currentEvent.dueAt)}
                      </span>
                    )
                  )}
                  {isChildDisplay ? (
                    <>
                      <span className="text-slate-500 dark:text-slate-400">
                        出題記事: {displayArticle?.title ?? displayQuiz.articleId}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        元記事: {currentArticle?.title ?? currentQuiz.articleId}
                      </span>
                    </>
                  ) : (
                    currentArticle && (
                      <span className="text-slate-500 dark:text-slate-400">
                        {currentArticle.title}
                      </span>
                    )
                  )}
                </div>
                {resolving && (
                  <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                    類題を準備中…
                  </p>
                )}
                <p className="mt-2 font-medium">{displayQuiz.question}</p>
                {displayObjectivePayload ? (
                  <div className="mt-2">
                    <ObjectiveQuestion
                      quiz={displayObjectivePayload}
                      value={currentObjectiveResponse}
                      onChange={(value) =>
                        setObjectiveResponses((prev) => ({
                          ...prev,
                          [currentQuiz.id]: value,
                        }))
                      }
                      disabled={
                        grading[currentQuiz.id] === true ||
                        Boolean(currentResult) ||
                        resolving
                      }
                    />
                  </div>
                ) : currentQuiz.type === "essay" ? (
                  <label className="mt-2 flex flex-col gap-1 text-sm">
                    <span>あなたの解答（2000字以内）</span>
                    <textarea
                      value={answers[currentQuiz.id] ?? ""}
                      onChange={(e) =>
                        setAnswers((prev) => ({
                          ...prev,
                          [currentQuiz.id]: e.target.value,
                        }))
                      }
                      rows={6}
                      maxLength={2000}
                      placeholder="根拠・理由・具体策を含めて書いてください"
                      aria-label={`解答（${currentQuiz.id}）`}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </label>
                ) : (
                  <>
                {currentQuiz.type === "choice" &&
                  currentQuiz.choices !== undefined &&
                  currentQuiz.choices.length >= 2 && (
                    <fieldset className="mt-2">
                      <legend className="text-sm text-slate-600 dark:text-slate-300">
                        選択肢から1つ選んでください
                      </legend>
                      <div className="mt-1 flex flex-col gap-1">
                        {currentQuiz.choices.map((choice) => (
                          <label
                            key={choice}
                            className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 py-1 text-sm dark:border-slate-700"
                          >
                            <input
                              type="radio"
                              name={`answer-${currentQuiz.id}`}
                              value={choice}
                              checked={
                                (answers[currentQuiz.id] ?? "") === choice
                              }
                              onChange={() =>
                                setAnswers((prev) => ({
                                  ...prev,
                                  [currentQuiz.id]: choice,
                                }))
                              }
                            />
                            <span>{choice}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                {currentQuiz.type === "truefalse" && (
                  <div className="mt-2 flex gap-2">
                    {(["○", "×"] as const).map((mark) => {
                      const selected = (answers[currentQuiz.id] ?? "") === mark;
                      return (
                        <button
                          key={mark}
                          type="button"
                          aria-pressed={selected}
                          onClick={() =>
                            setAnswers((prev) => ({ ...prev, [currentQuiz.id]: mark }))
                          }
                          className={`rounded-lg border px-3 py-1 text-sm ${
                            selected
                              ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900"
                              : "border-slate-300 dark:border-slate-700"
                          }`}
                        >
                          {mark}
                        </button>
                      );
                    })}
                  </div>
                )}
                {currentQuiz.type !== "essay" &&
                  !(
                    currentQuiz.type === "choice" &&
                    currentQuiz.choices !== undefined &&
                    currentQuiz.choices.length >= 2
                  ) && (
                  <label className="mt-2 flex flex-col gap-1 text-sm">
                    <span>あなたの解答</span>
                    <input
                      type="text"
                      value={answers[currentQuiz.id] ?? ""}
                      onChange={(e) =>
                        setAnswers((prev) => ({
                          ...prev,
                          [currentQuiz.id]: e.target.value,
                        }))
                      }
                      placeholder={
                        currentQuiz.type === "truefalse"
                          ? "○ か × で答えてください"
                          : "解答を入力してください"
                      }
                      aria-label={`解答（${currentQuiz.id}）`}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </label>
                )}
                  </>
                )}
                {!currentResult && (
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleAnswer(currentQuiz)}
                      disabled={
                        grading[currentQuiz.id] === true ||
                        !objectiveComplete ||
                        resolving
                      }
                      className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                    >
                      {grading[currentQuiz.id] === true
                        ? currentQuiz.type === "essay"
                          ? "採点中…（2段階目）"
                          : "採点中…"
                        : "回答する"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSession((s) =>
                          s ? advanceAfterSkip(s, currentQuiz.id) : s,
                        )
                      }
                      disabled={
                        grading[currentQuiz.id] === true || resolving
                      }
                      className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50 dark:border-slate-700"
                    >
                      あとで解く
                    </button>
                  </div>
                )}
                {currentResult && currentResult.kind === "old" && (
                  <div
                    role="status"
                    className="mt-2 rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800"
                  >
                    <p className="font-medium">
                      {currentResult.correct
                        ? `正解（${currentResult.score}点）`
                        : `不正解（${currentResult.score}点）`}
                    </p>
                    <p className="mt-1">{currentResult.reason}</p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      次回 {formatDate(currentResult.nextDueAt)}
                      {currentResult.strictFallback ? "（厳密判定による予備採点）" : ""}
                    </p>
                  </div>
                )}
                {currentResult && currentResult.kind === "essay" && (
                  <div
                    role="status"
                    className="mt-2 rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800"
                  >
                    <p className="font-medium">
                      {currentResult.hold
                        ? `採点保留（${currentResult.total}/${currentResult.max}点・参考値）`
                        : currentResult.pass
                          ? `総合 ${currentResult.total}/${currentResult.max}点（合格目安）`
                          : `総合 ${currentResult.total}/${currentResult.max}点（もう一歩）`}
                    </p>
                    <table className="mt-2 w-full border-collapse text-sm">
                      <thead>
                        <tr className="text-left text-xs text-slate-500 dark:text-slate-400">
                          <th className="py-1 pr-2">観点</th>
                          <th className="py-1 pr-2">点数</th>
                          <th className="py-1">理由</th>
                        </tr>
                      </thead>
                      <tbody>
                        {currentResult.axisScores.map((s) => (
                          <tr
                            key={s.axis}
                            className="border-t border-slate-200 dark:border-slate-700"
                          >
                            <td className="py-1 pr-2">{axisLabel(s.axis)}</td>
                            <td className="py-1 pr-2">{s.score}/4</td>
                            <td className="py-1">
                              {s.reason}
                              {s.quote ? `（引用「${s.quote}」）` : ""}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="mt-2">良かった点：{currentResult.strengths}</p>
                    <p className="mt-1">改善点：{currentResult.improvements}</p>
                    <p className="mt-1">改善方法：{currentResult.howToImprove}</p>
                    <p className="mt-1">深掘り視点：{currentResult.deeper}</p>
                    <p className="mt-1">改善参考例：{currentResult.improvedExample}</p>
                    <p className="mt-1">
                      信頼度：{confidenceLabel(currentResult.confidence)}
                      {currentResult.hold && currentResult.holdReason
                        ? `・保留：${currentResult.holdReason}`
                        : ""}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      AIによる練習用評価であり、SFC公式基準・合否予測ではありません。
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      次回 {formatDate(currentResult.nextDueAt)}
                    </p>
                  </div>
                )}
                {currentResult && currentResult.kind === "objective" && (
                  <ObjectiveFeedback
                    quiz={currentResult.payload}
                    correct={currentResult.correct}
                    correctAnswer={currentResult.correctAnswer}
                    nextDueAt={currentResult.nextDueAt}
                    personalFeedback={
                      currentPersonalFeedback?.status === "ready"
                        ? currentPersonalFeedback.data
                        : null
                    }
                    personalFeedbackLoading={
                      currentPersonalFeedback?.status === "loading"
                    }
                    personalFeedbackError={
                      currentPersonalFeedback?.status === "error"
                        ? currentPersonalFeedback.message
                        : null
                    }
                  />
                )}
                {currentResult && (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSession((s) =>
                          s ? advanceAfterAnswer(s, currentQuiz.id) : s,
                        )
                      }
                      disabled={grading[currentQuiz.id] === true}
                      className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                    >
                      次の問題へ
                    </button>
                  </div>
                )}
          </div>
        </>
      ) : !loading && session && complete && session.order.length > 0 ? (
        <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <h2 className="text-lg font-bold">今日の復習は完了です</h2>
          <p className="mt-2 text-sm">
            {stats.total === 0
              ? "まだ記録がありません"
              : `${stats.correct}/${stats.total}問正解（正答率${stats.accuracy ?? 0}%）`}
          </p>
          {completedNextDue && (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              次回 {formatDate(completedNextDue)}
            </p>
          )}
        </div>
      ) : !loading && dueIds.length === 0 ? (
        <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <h2 className="text-lg font-bold">今日の復習は完了です</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            期限前のカードはありません
          </p>
        </div>
      ) : null}
    </section>
  );
}
