"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteArticle,
  getArticle,
  listArticles,
  toggleFav,
  updateMemo,
  type ArticleSort,
} from "../../lib/repo/articles";
import { exportJSON, importJSON, ensureSeeded } from "../../lib/db";
import { listCategories } from "../../lib/repo/settings";
import type { Article } from "../../lib/validate";

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ja-JP");
  } catch {
    return iso;
  }
}

export default function LibraryPage() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("すべて");
  const [sort, setSort] = useState<ArticleSort>("newest");
  const [favOnly, setFavOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Article | null>(null);
  const [memo, setMemo] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      await ensureSeeded();
      const [cats, list] = await Promise.all([
        listCategories(),
        listArticles({ q, category, sort, fav: favOnly || undefined }),
      ]);
      setCategories(cats);
      setArticles(list);
    } catch {
      setNotice("一覧を読み込めませんでした。");
    } finally {
      setLoading(false);
    }
  }, [q, category, sort, favOnly]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function openDetail(id: string) {
    setSelectedId(id);
    setNotice(null);
    try {
      const a = await getArticle(id);
      setDetail(a);
      setMemo(a?.memo ?? "");
    } catch {
      setNotice("詳細を読み込めませんでした。");
    }
  }

  async function handleToggleFav(id: string) {
    try {
      const updated = await toggleFav(id);
      setArticles((prev) => prev.map((a) => (a.id === id ? updated : a)));
      if (detail?.id === id) setDetail(updated);
    } catch {
      setNotice("お気に入りを更新できませんでした。");
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm("この記事を削除しますか？")) return;
    try {
      await deleteArticle(id);
      setArticles((prev) => prev.filter((a) => a.id !== id));
      if (detail?.id === id) {
        setDetail(null);
        setSelectedId(null);
      }
      setNotice("削除しました。");
    } catch {
      setNotice("削除できませんでした。");
    }
  }

  async function handleSaveMemo() {
    if (!detail) return;
    setSaving(true);
    setNotice(null);
    try {
      const updated = await updateMemo(detail.id, memo);
      setDetail(updated);
      setArticles((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setNotice("メモを保存しました。");
    } catch {
      setNotice("メモを保存できませんでした。");
    } finally {
      setSaving(false);
    }
  }

  async function handleExport() {
    setNotice(null);
    try {
      const json = await exportJSON();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `newsbrain-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice("エクスポートしました。");
    } catch {
      setNotice("エクスポートできませんでした。");
    }
  }

  async function handleImportFile(file: File) {
    setNotice(null);
    try {
      const text = await file.text();
      const result = await importJSON(text);
      setNotice(`取り込みました（記事${result.articles}件・カテゴリ${result.categories}件）。`);
      await refresh();
    } catch {
      setNotice("取り込めませんでした。ファイル形式を確認してください。");
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">ライブラリ</h1>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="検索（タイトル・要約・メモ）"
          aria-label="記事を検索"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="カテゴリで絞り込み"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="すべて">すべて</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as ArticleSort)}
          aria-label="並び順"
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <option value="newest">新しい順</option>
          <option value="oldest">古い順</option>
          <option value="title">タイトル順</option>
        </select>
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={favOnly}
            onChange={(e) => setFavOnly(e.target.checked)}
          />
          お気に入りのみ
        </label>
        <button
          type="button"
          onClick={() => void handleExport()}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700"
        >
          エクスポート
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700"
        >
          インポート
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void handleImportFile(f);
          }}
        />
      </div>

      {loading && <p className="text-sm">読み込み中…</p>}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      {!loading && articles.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          まだ保存された記事がありません。「分析」画面で記事を取り込み、保存してください。
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {articles.map((a) => (
            <li
              key={a.id}
              className={`rounded-lg border p-3 dark:border-slate-700 ${
                selectedId === a.id ? "border-slate-500" : "border-slate-200"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void openDetail(a.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate font-medium">{a.title}</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {a.category}・{formatDate(a.savedAt)}
                    {a.site ? `・${a.site}` : ""}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleFav(a.id)}
                  aria-label={a.fav ? "お気に入りを外す" : "お気に入りにする"}
                  className="shrink-0 rounded px-2 py-1 text-lg"
                >
                  {a.fav ? "★" : "☆"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(a.id)}
                  className="shrink-0 rounded-lg border border-slate-300 px-2 py-1 text-xs dark:border-slate-700"
                >
                  削除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {detail && (
        <div className="rounded-lg border border-slate-300 p-4 dark:border-slate-700">
          <h2 className="text-lg font-bold">{detail.title}</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {detail.site ?? ""} {detail.url ?? ""}・保存 {formatDate(detail.savedAt)}
          </p>
          {detail.summary && <p className="mt-3 text-sm">{detail.summary}</p>}
          {detail.excerpt.length > 0 && (
            <div className="mt-3 flex flex-col gap-2">
              {detail.excerpt.map((ex, i) => (
                <blockquote
                  key={i}
                  className="border-l-2 border-slate-300 pl-3 text-sm text-slate-600 dark:border-slate-600 dark:text-slate-300"
                >
                  {ex}
                </blockquote>
              ))}
            </div>
          )}
          <label className="mt-4 flex flex-col gap-1 text-sm">
            <span className="font-medium">メモ</span>
            <textarea
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              rows={4}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
            />
          </label>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => void handleSaveMemo()}
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
            >
              {saving ? "保存中…" : "メモを保存"}
            </button>
            <button
              type="button"
              onClick={() => {
                setDetail(null);
                setSelectedId(null);
              }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
            >
              閉じる
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
