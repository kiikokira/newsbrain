"use client";

import { useState } from "react";
import Link from "next/link";
import { useAnalyze } from "../../hooks/useAnalyze";
import { getArticle } from "../../lib/repo/articles";
import { isSafeHttpUrl, type Article } from "../../lib/validate";

interface FetchedMeta {
  title: string;
  site: string;
  publishedAt: string | null;
  excerpt: string[];
  chars: number;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ja-JP");
  } catch {
    return iso;
  }
}

export default function AnalyzePage() {
  const {
    data,
    fromCache,
    error,
    quizError,
    busy,
    progress,
    articleId,
    analyzedAt,
    analyzeAndSave,
    cancel,
    reset,
  } = useAnalyze();

  const [tab, setTab] = useState<"url" | "text">("url");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [meta, setMeta] = useState<FetchedMeta | null>(null);
  const [model, setModel] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Article | null>(null);
  const [quizCount, setQuizCount] = useState<number | null>(null);
  const [redisplayError, setRedisplayError] = useState<string | null>(null);

  const savedExcerptOmitted =
    saved?.excerptTotalChars !== undefined &&
    saved.excerptTotalChars > saved.excerpt.join("").length;

  async function handleFetch() {
    const target = url.trim();
    if (target === "" || fetching) return;
    setFetching(true);
    setFetchError(null);
    setMeta(null);
    try {
      const res = await fetch("/api/article/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target }),
      });
      const body = (await res.json().catch(() => null)) as
        | (Partial<FetchedMeta> & { error?: unknown })
        | null;
      if (!res.ok) {
        const message =
          body && typeof body.error === "string" && body.error !== ""
            ? body.error
            : "記事の取得に失敗しました";
        setFetchError(message);
        return;
      }
      const fetched: FetchedMeta = {
        title: typeof body?.title === "string" ? body.title : "",
        site: typeof body?.site === "string" ? body.site : "",
        publishedAt:
          typeof body?.publishedAt === "string" ? body.publishedAt : null,
        excerpt: Array.isArray(body?.excerpt)
          ? (body.excerpt as unknown[]).filter(
              (e): e is string => typeof e === "string",
            )
          : [],
        chars: typeof body?.chars === "number" ? body.chars : 0,
      };
      setMeta(fetched);
      // 取得した抜粋を分析テキストに使う（全文は保持しない）
      setText(fetched.excerpt.join("\n\n"));
    } catch {
      setFetchError("記事の取得に失敗しました");
    } finally {
      setFetching(false);
    }
  }

  async function handleAnalyze() {
    const inputText = text.trim();
    if (inputText === "" || busy) return;
    setSaved(null);
    setQuizCount(null);
    setRedisplayError(null);
    const result = await analyzeAndSave({
      text: inputText,
      title: tab === "url" ? meta?.title || undefined : undefined,
      site: tab === "url" ? meta?.site || undefined : undefined,
      url: tab === "url" ? url.trim() || undefined : undefined,
      publishedAt: tab === "url" ? (meta?.publishedAt ?? null) : null,
      totalChars:
        tab === "url" && meta && text === meta.excerpt.join("\n\n")
          ? meta.chars
          : undefined,
      model: model.trim() !== "" ? model.trim() : undefined,
    });
    if (result) {
      setQuizCount(result.quizCount);
      try {
        const record = await getArticle(result.articleId);
        setSaved(record);
      } catch {
        setRedisplayError("保存した記事を読み込めませんでした。");
      }
    }
  }

  async function handleRedisplay() {
    if (!articleId) return;
    setRedisplayError(null);
    try {
      const record = await getArticle(articleId);
      if (!record) {
        setRedisplayError("保存した記事が見つかりません。");
        return;
      }
      setSaved(record);
    } catch {
      setRedisplayError("保存した記事を読み込めませんでした。");
    }
  }

  function handleReset() {
    reset();
    setSaved(null);
    setQuizCount(null);
    setRedisplayError(null);
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">分析</h1>

      <div role="tablist" aria-label="入力方法" className="flex gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "url"}
          onClick={() => setTab("url")}
          className={`rounded-lg px-4 py-2 text-sm font-medium ${
            tab === "url"
              ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
              : "border border-slate-300 dark:border-slate-700"
          }`}
        >
          URL
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "text"}
          onClick={() => setTab("text")}
          className={`rounded-lg px-4 py-2 text-sm font-medium ${
            tab === "text"
              ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
              : "border border-slate-300 dark:border-slate-700"
          }`}
        >
          本文
        </button>
      </div>

      {tab === "url" && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">記事URL</span>
            <span className="flex gap-2">
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/article"
                aria-label="記事URL"
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={() => void handleFetch()}
                disabled={fetching || url.trim() === ""}
                className="shrink-0 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50 dark:border-slate-700"
              >
                {fetching ? "取得中…" : "取得"}
              </button>
            </span>
          </label>
          {fetchError && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {fetchError}
            </p>
          )}
          {meta && (
            <div className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
              <p className="font-medium">{meta.title || "（タイトルなし）"}</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {meta.site}・公開日 {formatDateTime(meta.publishedAt)}・
                {meta.chars}字
              </p>
            </div>
          )}
        </div>
      )}

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          {tab === "url" ? "分析する本文（取得した抜粋）" : "分析する本文"}
        </span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          placeholder="ニュース記事の本文を貼り付けてください"
          aria-label="分析する本文"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">モデル（任意・空欄は既定）</span>
        <input
          type="text"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="例: qwen3:8b"
          aria-label="モデル名"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
        />
      </label>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleAnalyze()}
          disabled={busy || text.trim() === ""}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
        >
          {busy ? "分析中…" : "分析して保存"}
        </button>
        {busy && (
          <button
            type="button"
            onClick={cancel}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
          >
            キャンセル
          </button>
        )}
        <button
          type="button"
          onClick={handleReset}
          disabled={busy}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-slate-700"
        >
          リセット
        </button>
      </div>

      {busy && (
        <p role="status" className="text-sm">
          分析中…段階 {progress.stage}（{progress.done}/{progress.total}）
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {quizError && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {quizError}
        </p>
      )}

      {quizCount !== null && quizCount > 0 && (
        <p role="status" className="text-sm text-slate-600 dark:text-slate-300">
          短時間復習 5問を保存しました（目安3〜5分）{" "}
          <Link href="/review" className="underline">
            復習を始める
          </Link>
        </p>
      )}

      {fromCache && data && (
        <p role="status" className="text-sm text-slate-600 dark:text-slate-300">
          キャッシュから表示しました（再推論なし）。
        </p>
      )}

      {data && (
        <div className="flex flex-col gap-3 rounded-lg border border-slate-300 p-4 dark:border-slate-700">
          <h2 className="text-lg font-bold">分析結果</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            公開日 {formatDateTime(saved?.publishedAt ?? meta?.publishedAt)}
            　分析日 {formatDateTime(analyzedAt)}
            　保存日時 {formatDateTime(saved?.savedAt)}
          </p>
          <div>
            <h3 className="text-sm font-bold">要約</h3>
            <p className="mt-1 text-sm">{data.summary}</p>
          </div>
          <div>
            <h3 className="text-sm font-bold">要点</h3>
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm">
              {data.points.map((p, i) => (
                <li key={i}>
                  {p}
                  <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                    [{data.provenance[i] ?? "?"}]
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-bold">背景</h3>
            <p className="mt-1 text-sm">{data.background}</p>
          </div>
          {articleId && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>保存しました（ID: {articleId}）。</span>
              <button
                type="button"
                onClick={() => void handleRedisplay()}
                className="rounded-lg border border-slate-300 px-3 py-1 text-sm dark:border-slate-700"
              >
                保存済み記事を再表示
              </button>
              <Link href="/library" className="underline">
                ライブラリで見る
              </Link>
            </div>
          )}
          {redisplayError && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {redisplayError}
            </p>
          )}
          {saved?.excerpt && saved.excerpt.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-bold">保存した抜粋</h3>
              {saved.excerpt.map((ex, i) => (
                <blockquote
                  key={i}
                  className="border-l-2 border-slate-300 pl-3 text-sm text-slate-600 dark:border-slate-600 dark:text-slate-300"
                >
                  {ex}
                </blockquote>
              ))}
              {savedExcerptOmitted && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  抜粋ここまで（以下省略）。続きは元記事でお読みください。全{saved.excerptTotalChars}字
                  {saved.url && isSafeHttpUrl(saved.url) && (
                    <>
                      {" "}
                      <a href={saved.url} target="_blank" rel="noopener noreferrer" className="underline">
                        {saved.site || saved.url}
                      </a>
                    </>
                  )}
                  {saved.publishedAt && ` 公開日 ${formatDateTime(saved.publishedAt)}`}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
