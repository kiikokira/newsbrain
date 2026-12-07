"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  db,
  type AttemptEntry,
  type LearnEvent,
  type QuizEntry,
} from "../../lib/db";
import {
  GRADE_PASS_SCORE,
  gradeStrict,
  nextLevel,
  nextReview,
} from "../../lib/srs";

interface ArticleLite {
  id: string;
  title: string;
  category?: string;
}

interface GradeResult {
  correct: boolean;
  score: number;
  reason: string;
  nextDueAt: string;
  strictFallback: boolean;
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

export default function ReviewPage() {
  const [quizzes, setQuizzes] = useState<QuizEntry[]>([]);
  const [attempts, setAttempts] = useState<AttemptEntry[]>([]);
  const [events, setEvents] = useState<LearnEvent[]>([]);
  const [articles, setArticles] = useState<ArticleLite[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, GradeResult>>({});
  const [grading, setGrading] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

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
          category: a.category,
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
    const total = attempts.length;
    const correct = attempts.filter((a) => a.correct).length;
    const accuracy = total === 0 ? null : Math.round((correct / total) * 100);
    const now = Date.now();
    let due = 0;
    for (const q of quizzes) {
      const ev = eventByQuizId.get(q.id);
      if (!ev) {
        due += 1;
      } else if (new Date(ev.dueAt).getTime() <= now) {
        due += 1;
      }
    }
    // 苦手分野: 記事ごとの正答率が低い順に最大3件
    const byArticle = new Map<string, { total: number; correct: number }>();
    for (const a of attempts) {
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
  }, [attempts, quizzes, eventByQuizId, articleById]);

  const queue = useMemo(() => {
    const now = Date.now();
    const withDue = quizzes.map((q) => {
      const ev = eventByQuizId.get(q.id);
      const attempted = attempts.some((a) => a.quizId === q.id);
      const due = !ev || new Date(ev.dueAt).getTime() <= now || !attempted;
      return { quiz: q, event: ev ?? null, due };
    });
    return withDue.sort((a, b) => Number(b.due) - Number(a.due));
  }, [quizzes, eventByQuizId, attempts]);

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

  async function handleAnswer(quiz: QuizEntry) {
    const answer = (answers[quiz.id] ?? "").trim();
    if (answer === "") {
      setNotice("解答を入力してください。");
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
        [quiz.id]: { correct, score, reason, nextDueAt: dueAt, strictFallback },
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

      {!loading && quizzes.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          まだ復習カードがありません。分析画面で記事を分析し、理解度問題を保存してください。
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {queue.map(({ quiz, event, due }) => {
            const result = results[quiz.id];
            const article = articleById.get(quiz.articleId);
            return (
              <li
                key={quiz.id}
                className="rounded-lg border border-slate-200 p-4 dark:border-slate-700"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full border border-slate-300 px-2 py-0.5 dark:border-slate-600">
                    {typeLabel(quiz.type)}
                  </span>
                  {due ? (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 dark:bg-amber-900 dark:text-amber-100">
                      復習のタイミングです
                    </span>
                  ) : (
                    event && (
                      <span className="text-slate-500 dark:text-slate-400">
                        次回 {formatDate(event.dueAt)}
                      </span>
                    )
                  )}
                  {article && (
                    <span className="text-slate-500 dark:text-slate-400">
                      {article.title}
                    </span>
                  )}
                </div>
                <p className="mt-2 font-medium">{quiz.question}</p>
                {quiz.type === "choice" &&
                  quiz.choices !== undefined &&
                  quiz.choices.length >= 2 && (
                    <fieldset className="mt-2">
                      <legend className="text-sm text-slate-600 dark:text-slate-300">
                        選択肢から1つ選んでください
                      </legend>
                      <div className="mt-1 flex flex-col gap-1">
                        {quiz.choices.map((choice) => (
                          <label
                            key={choice}
                            className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 py-1 text-sm dark:border-slate-700"
                          >
                            <input
                              type="radio"
                              name={`answer-${quiz.id}`}
                              value={choice}
                              checked={
                                (answers[quiz.id] ?? "") === choice
                              }
                              onChange={() =>
                                setAnswers((prev) => ({
                                  ...prev,
                                  [quiz.id]: choice,
                                }))
                              }
                            />
                            <span>{choice}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                {quiz.type === "truefalse" && (
                  <div className="mt-2 flex gap-2">
                    {(["○", "×"] as const).map((mark) => {
                      const selected = (answers[quiz.id] ?? "") === mark;
                      return (
                        <button
                          key={mark}
                          type="button"
                          aria-pressed={selected}
                          onClick={() =>
                            setAnswers((prev) => ({ ...prev, [quiz.id]: mark }))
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
                {!(
                  quiz.type === "choice" &&
                  quiz.choices !== undefined &&
                  quiz.choices.length >= 2
                ) && (
                  <label className="mt-2 flex flex-col gap-1 text-sm">
                    <span>あなたの解答</span>
                    <input
                      type="text"
                      value={answers[quiz.id] ?? ""}
                      onChange={(e) =>
                        setAnswers((prev) => ({
                          ...prev,
                          [quiz.id]: e.target.value,
                        }))
                      }
                      placeholder={
                        quiz.type === "truefalse"
                          ? "○ か × で答えてください"
                          : "解答を入力してください"
                      }
                      aria-label={`解答（${quiz.id}）`}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </label>
                )}
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => void handleAnswer(quiz)}
                    disabled={grading[quiz.id] === true}
                    className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                  >
                    {grading[quiz.id] === true ? "採点中…" : "回答する"}
                  </button>
                </div>
                {result && (
                  <div
                    role="status"
                    className="mt-2 rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800"
                  >
                    <p className="font-medium">
                      {result.correct
                        ? `正解（${result.score}点）`
                        : `不正解（${result.score}点）`}
                    </p>
                    <p className="mt-1">{result.reason}</p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      次回 {formatDate(result.nextDueAt)}
                      {result.strictFallback ? "（厳密判定による予備採点）" : ""}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
