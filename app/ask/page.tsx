"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { db } from "../../lib/db";
import { retrieve } from "../../lib/retrieve";
import type { Article } from "../../lib/validate";

interface AskResult {
  answer: string;
  usedIds: string[];
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ja-JP");
  } catch {
    return iso;
  }
}

export default function AskPage() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [q, setQ] = useState("");
  const [result, setResult] = useState<AskResult | null>(null);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    db.articles
      .toArray()
      .then((all) => {
        if (!cancelled) {
          setArticles(all);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNotice("保存記事を読み込めませんでした。");
          setLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleAsk() {
    const question = q.trim();
    if (question === "" || asking) {
      if (question === "") setNotice("質問を入力してください。");
      return;
    }
    setAsking(true);
    setNotice(null);
    setResult(null);
    try {
      // 根拠は保存記事の要約だけ（最大5件）。外部検索は使わない。
      const grounded = retrieve(articles, question, 5);
      const docs = grounded.map((a) => ({
        id: a.id,
        title: a.title,
        summary: (a.summary ?? a.excerpt[0] ?? "").slice(0, 800),
      }));
      if (grounded.length === 0 && articles.length > 0) {
        setNotice(
          "関連する保存記事が見つからなかったため、保存記事なしで問い合わせます。言葉を変えるか、分析画面で記事を追加してください。",
        );
      }
      const res = await fetch("/api/analyze/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: question, docs }),
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const message =
          typeof data === "object" && data !== null && "message" in data
            ? String((data as { message: unknown }).message)
            : "確認できない";
        setNotice(message);
        return;
      }
      const answer =
        typeof data === "object" && data !== null && "answer" in data
          ? String((data as { answer: unknown }).answer)
          : "";
      const usedIds =
        typeof data === "object" && data !== null && "usedIds" in data
          ? ((data as { usedIds: unknown }).usedIds as string[])
          : [];
      if (answer.trim() === "") {
        setNotice("確認できない");
        return;
      }
      setResult({
        answer,
        usedIds: Array.isArray(usedIds)
          ? usedIds.filter((id) => typeof id === "string").slice(0, 5)
          : [],
      });
    } catch {
      setNotice("質問できませんでした。もう一度お試しください。");
    } finally {
      setAsking(false);
    }
  }

  const usedArticles = (result?.usedIds ?? [])
    .map((id) => articles.find((a) => a.id === id))
    .filter((a): a is Article => a !== undefined);

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">質問</h1>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        保存した記事の要約だけを根拠にAIが答えます（最大5件）。外部検索は行いません。
      </p>

      {loaded && articles.length === 0 && (
        <p className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
          まだ保存された記事がありません。
          <Link href="/analyze" className="underline">
            分析
          </Link>
          画面で記事を取り込み、保存してから質問してください。
        </p>
      )}

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">質問</span>
        <textarea
          value={q}
          onChange={(e) => setQ(e.target.value)}
          rows={3}
          placeholder="例: 半導体工場の追加投資の背景は？"
          aria-label="質問文"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
        />
      </label>
      <div>
        <button
          type="button"
          onClick={() => void handleAsk()}
          disabled={asking}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
        >
          {asking ? "回答中…" : "質問する"}
        </button>
      </div>

      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      {result && (
        <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <h2 className="font-bold">回答</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm">{result.answer}</p>
          {usedArticles.length > 0 && (
            <div className="mt-3">
              <h3 className="text-sm font-medium">
                利用した記事（{usedArticles.length}件）
              </h3>
              <ul className="mt-1 flex flex-col gap-1 text-sm text-slate-600 dark:text-slate-300">
                {usedArticles.map((a) => (
                  <li key={a.id}>
                    {a.title}
                    <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                      {a.category}・{formatDate(a.savedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
