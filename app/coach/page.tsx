"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { db } from "../../lib/db";
import { attemptsForRoot, rootQuizzes } from "../../lib/review-queue";

interface CoachStats {
  total: number;
  due: number;
  accuracy: number | null;
  weak: { title: string; rate: number }[];
}

interface CoachResult {
  suggestions: string[];
  fallback: boolean;
}

function buildStats(
  total: number,
  due: number,
  accuracy: number | null,
  weak: CoachStats["weak"],
): CoachStats {
  return { total, due, accuracy, weak };
}

export default function CoachPage() {
  const [result, setResult] = useState<CoachResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const [articles, quizzes, attempts, events] = await Promise.all([
        db.articles.toArray(),
        db.quizzes.toArray(),
        db.attempts.orderBy("at").toArray(),
        db.learnEvents.toArray(),
      ]);

      const now = Date.now();
      const eventByQuizId = new Map(events.map((e) => {
        const quizId = e.id.startsWith("learn-")
          ? e.id.slice("learn-".length)
          : e.articleId;
        return [quizId, e];
      }));
      let due = 0;
      const quizById = new Map(quizzes.map((quiz) => [quiz.id, quiz] as const));
      for (const quiz of rootQuizzes(quizzes)) {
        const ev = eventByQuizId.get(quiz.id);
        const attempted =
          attemptsForRoot(quiz.id, attempts, quizById).length > 0;
        if (!ev || new Date(ev.dueAt).getTime() <= now || !attempted) due += 1;
      }
      const correct = attempts.filter((a) => a.correct).length;
      const accuracy =
        attempts.length === 0
          ? null
          : Math.round((correct / attempts.length) * 100);

      const byArticle = new Map<string, { total: number; correct: number }>();
      for (const a of attempts) {
        const entry = byArticle.get(a.articleId) ?? { total: 0, correct: 0 };
        entry.total += 1;
        if (a.correct) entry.correct += 1;
        byArticle.set(a.articleId, entry);
      }
      const titleById = new Map(articles.map((a) => [a.id, a.title] as const));
      const weak = [...byArticle.entries()]
        .map(([articleId, v]) => ({
          title: titleById.get(articleId) ?? articleId,
          rate: Math.round((v.correct / v.total) * 100),
        }))
        .sort((a, b) => a.rate - b.rate)
        .slice(0, 3);

      const stats = buildStats(articles.length, due, accuracy, weak);
      const docs = [...articles]
        .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1))
        .slice(0, 5)
        .map((a) => ({
          id: a.id,
          title: a.title,
          summary: (a.summary ?? a.excerpt[0] ?? "").slice(0, 800),
        }));

      const res = await fetch("/api/analyze/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stats, docs }),
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const message =
          typeof data === "object" && data !== null && "message" in data
            ? String((data as { message: unknown }).message)
            : "確認できない";
        throw new Error(message);
      }
      const suggestions =
        typeof data === "object" && data !== null && "suggestions" in data
          ? ((data as { suggestions: unknown }).suggestions as unknown)
          : [];
      if (!Array.isArray(suggestions) || suggestions.length === 0) {
        throw new Error("確認できない");
      }
      setResult({
        suggestions: suggestions
          .filter((s): s is string => typeof s === "string")
          .map((s) => s.slice(0, 300))
          .slice(0, 3),
        fallback:
          typeof data === "object" &&
          data !== null &&
          "fallback" in data &&
          (data as { fallback: unknown }).fallback === true,
      });
    } catch (e) {
      setNotice(
        e instanceof Error ? e.message : "助言を取得できませんでした。",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">コーチ</h1>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        保存記事と学習記録だけをもとに、次の学習の進め方を最大3件で提案します。
      </p>

      {loading && <p className="text-sm">読み込み中…</p>}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      {!loading && result && (
        <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <h2 className="font-bold">
            今日の提案
            {result.fallback && (
              <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                （学習記録からの案内）
              </span>
            )}
          </h2>
          <ol className="mt-2 flex list-decimal flex-col gap-2 pl-5 text-sm">
            {result.suggestions.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <button
            type="button"
            onClick={() => void refresh()}
            className="mt-3 rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700"
          >
            更新する
          </button>
        </div>
      )}

      {!loading && (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          分析は
          <Link href="/analyze" className="underline">
            分析
          </Link>
          、問題演習は
          <Link href="/review" className="underline">
            復習
          </Link>
          画面から進められます。
        </p>
      )}
    </section>
  );
}
