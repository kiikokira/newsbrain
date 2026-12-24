"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { db, type AttemptEntry } from "../lib/db";
import { countByCategory, todayPicks } from "../lib/retrieve";
import { attemptsForRoot, rootQuizzes } from "../lib/review-queue";
import type { Article } from "../lib/validate";

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ja-JP");
  } catch {
    return iso;
  }
}

export default function HomePage() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [due, setDue] = useState(0);
  const [history, setHistory] = useState<AttemptEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [arts, quizzes, attempts, events] = await Promise.all([
          db.articles.toArray(),
          db.quizzes.toArray(),
          db.attempts.orderBy("at").toArray(),
          db.learnEvents.toArray(),
        ]);
        if (cancelled) return;
        setArticles(arts);
        const now = Date.now();
        const eventByQuizId = new Map(
          events.map((e) => {
            const quizId = e.id.startsWith("learn-")
              ? e.id.slice("learn-".length)
              : e.articleId;
            return [quizId, e];
          }),
        );
        let dueCount = 0;
        const quizById = new Map(quizzes.map((quiz) => [quiz.id, quiz] as const));
        for (const quiz of rootQuizzes(quizzes)) {
          const ev = eventByQuizId.get(quiz.id);
          const attempted =
            attemptsForRoot(quiz.id, attempts, quizById).length > 0;
          if (!ev || new Date(ev.dueAt).getTime() <= now || !attempted) {
            dueCount += 1;
          }
        }
        setDue(dueCount);
        setHistory([...attempts].reverse().slice(0, 5));
        setLoaded(true);
      } catch {
        if (!cancelled) {
          setNotice("ホームの情報を読み込めませんでした。");
          setLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const recent = [...articles]
    .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1))
    .slice(0, 5);
  const picks = todayPicks(articles, 3);
  const byCategory = countByCategory(articles);
  const titleById = new Map(articles.map((a) => [a.id, a.title] as const));

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">ホーム</h1>
      <p className="text-slate-600 dark:text-slate-300">
        NewsBrainへようこそ。ニュースを読み、理解を育てる学習アプリです。
      </p>

      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {loaded && articles.length === 0 && (
        <div className="rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-700">
          <p className="font-bold">はじめの一歩</p>
          <p className="mt-1 text-slate-600 dark:text-slate-300">
            まだ保存された記事がありません。
            <Link href="/analyze" className="underline">
              分析
            </Link>
            画面でニュース記事を取り込み、要約と要点を読んで保存しましょう。
            保存すると復習・マップ・コーチ・質問が使えるようになります。
          </p>
        </div>
      )}

      {loaded && articles.length > 0 && (
        <>
          <div className="grid gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700 sm:grid-cols-2">
            <p>保存記事数: {articles.length}件</p>
            <p>未復習カード: {due}件</p>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
            <h2 className="font-bold">今日のおすすめ（最大3件）</h2>
            {picks.length === 0 ? (
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                おすすめできる記事がありません。
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {picks.map((a) => (
                  <li key={a.id}>
                    {a.title}
                    <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                      {a.category}・{formatDate(a.savedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
            <h2 className="font-bold">最近の記事</h2>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {recent.map((a) => (
                <li key={a.id}>
                  {a.title}
                  <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                    {formatDate(a.savedAt)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
            <h2 className="font-bold">カテゴリ別</h2>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {byCategory.map((c) => (
                <li key={c.name}>
                  {c.name}: {c.count}件
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
            <h2 className="font-bold">学習履歴（直近5件）</h2>
            {history.length === 0 ? (
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                まだ解答履歴がありません。
                <Link href="/review" className="underline">
                  復習
                </Link>
                画面で問題を解いてみましょう。
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {history.map((h) => (
                  <li key={h.id}>
                    {h.correct ? "正解" : "不正解"}（{h.score ?? "—"}点）・
                    {titleById.get(h.articleId) ?? h.articleId}
                    <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                      {formatDate(h.at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      <p className="text-slate-600 dark:text-slate-300">
        左のメニューから「分析」「ライブラリ」「マップ」「復習」「コーチ」「質問」を開けます。
      </p>
    </section>
  );
}
