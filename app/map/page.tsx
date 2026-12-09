"use client";

/**
 * 知識マップ画面。保存済み記事をノード化し、保存直後の関連を
 * 順次1件ずつAI提案（同時1）する。0.6以上=接続、0.4〜0.6=候補、
 * 0.4未満は破棄。辺の削除・候補の表示切替に対応する。
 * 空（記事0件・辺0件）でも案内文を表示する。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import ConfirmDialog from "../../components/ConfirmDialog";
import KnowMap from "../../components/KnowMap";
import { db, type EdgeEntry } from "../../lib/db";
import { listArticles } from "../../lib/repo/articles";
import type { Article } from "../../lib/validate";
import { classifyScore, filterEdges } from "../../lib/graph";

interface ProposedEdge {
  toId: string;
  type: string;
  reason: string;
  score: number;
}

function makeEdgeId(fromId: string, toId: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.floor(Math.random() * 1e9).toString(36);
  return `edge-${Date.now()}-${rand}-${fromId.slice(0, 4)}-${toId.slice(0, 4)}`;
}

function articleText(a: Article): string {
  const parts = [a.summary ?? "", ...(a.excerpt ?? [])].filter(
    (s) => s.trim() !== "",
  );
  if (parts.length > 0) return parts.join("\n\n").slice(0, 8000);
  return a.title;
}

export default function MapPage() {
  const [articles, setArticles] = useState<Article[]>([]);
  const [edges, setEdges] = useState<EdgeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [proposingId, setProposingId] = useState<string | null>(null);
  const [showCandidates, setShowCandidates] = useState(true);
  const [hideEdgeIds, setHideEdgeIds] = useState<string[]>([]);
  const [confirmEdgeId, setConfirmEdgeId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const list = await listArticles({ sort: "newest" });
      setArticles(list);
      // 記事ノードの補完（id=記事id、kind=article）
      const existing = await db.nodes.toArray();
      const known = new Set(existing.map((n) => n.id));
      const missing = list.filter((a) => !known.has(a.id));
      if (missing.length > 0) {
        await db.nodes.bulkPut(
          missing.map((a) => ({
            id: a.id,
            kind: "article" as const,
            label: a.title.slice(0, 80),
            category: a.category,
          })),
        );
      }
      // 存在しない記事を指す辺・ノードの掃除はしない（履歴保持）。辺だけ最新化する。
      const allEdges = await db.edges.toArray();
      setEdges(allEdges);
    } catch {
      setNotice("マップを読み込めませんでした。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const nodes = useMemo(
    () =>
      articles.map((a) => ({
        id: a.id,
        label: a.title,
        category: a.category,
        kind: "article",
      })),
    [articles],
  );

  const visibleEdges = useMemo(() => {
    const hidden = new Set(hideEdgeIds);
    return filterEdges(edges.filter((e) => !hidden.has(e.id))).filter((e) =>
      showCandidates ? true : classifyScore(e.score) !== "candidate",
    );
  }, [edges, hideEdgeIds, showCandidates]);

  const edgeTargets = useMemo(() => {
    const map = new Map(articles.map((a) => [a.id, a.title] as const));
    return map;
  }, [articles]);

  /** 未提案（出辺なし）の最新記事を1件返す。なければnull。 */
  const nextUnproposed = useMemo(() => {
    const fromIds = new Set(edges.map((e) => e.fromId));
    return articles.find((a) => !fromIds.has(a.id)) ?? null;
  }, [articles, edges]);

  /** 指定記事の関連をAIに順次1件提案する（同時実行1）。 */
  async function proposeFor(articleId: string) {
    if (proposingId !== null) return;
    const target = articles.find((a) => a.id === articleId);
    if (!target) {
      setNotice("記事が見つかりません。");
      return;
    }
    const candidates = articles
      .filter((a) => a.id !== articleId)
      .slice(0, 20)
      .map((a) => ({
        id: a.id,
        title: a.title,
        summary: (a.summary ?? "").slice(0, 400),
        category: a.category,
      }));
    if (candidates.length === 0) {
      setNotice("関連の候補がありません。記事を2件以上保存してください。");
      return;
    }
    setProposingId(articleId);
    setNotice(null);
    try {
      const res = await fetch("/api/analyze/relations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          newId: articleId,
          text: articleText(target),
          candidates,
        }),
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
      const raw =
        typeof data === "object" && data !== null && "edges" in data
          ? (data as { edges: unknown }).edges
          : [];
      const list = (Array.isArray(raw) ? raw : []).filter(
        (e): e is ProposedEdge =>
          typeof e === "object" &&
          e !== null &&
          typeof (e as ProposedEdge).toId === "string",
      );
      // サーバー側で0.4未満は破棄済み。念のため再フィルタする。
      const kept = filterEdges(
        list.filter((e) => edgeTargets.has(e.toId)),
      );
      if (kept.length === 0) {
        setNotice("関連は見つかりませんでした。記事を増やすと提案が増えます。");
        // 再提案ループを避けるため空提案の記録は残さない（次回も提案対象）。
        return;
      }
      const records: EdgeEntry[] = kept.map((e) => ({
        id: makeEdgeId(articleId, e.toId),
        fromId: articleId,
        toId: e.toId,
        type: e.type,
        reason: e.reason,
        score: e.score,
      }));
      await db.edges.bulkPut(records);
      setEdges((prev) => [...prev, ...records]);
      const connected = records.filter((e) => classifyScore(e.score) === "connected").length;
      const cands = records.length - connected;
      setNotice(
        `関連を${records.length}件提案しました（接続${connected}件・候補${cands}件）。`,
      );
    } catch {
      setNotice("確認できない");
    } finally {
      setProposingId(null);
    }
  }

  async function handleDeleteEdge(id: string) {
    setNotice(null);
    try {
      await db.edges.delete(id);
      setEdges((prev) => prev.filter((e) => e.id !== id));
      setNotice("関連を削除しました。");
    } catch {
      setNotice("削除できませんでした。");
    }
  }

  function handleHideEdge(id: string) {
    setHideEdgeIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }

  function handleUnhideAll() {
    setHideEdgeIds([]);
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">マップ</h1>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        学習のつながりを地図として表示します。保存直後に順次1件ずつAIが関連を提案します（型6種＋根拠必須、0.6以上で接続・0.4〜0.6は候補・0.4未満は破棄）。
      </p>

      {loading && <p className="text-sm">読み込み中…</p>}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      {!loading && articles.length === 0 && (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          まだ保存された記事がありません。「分析」画面で記事を取り込み、保存してください。
        </p>
      )}

      {!loading && articles.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            type="button"
            disabled={proposingId !== null || nextUnproposed === null}
            onClick={() => {
              if (nextUnproposed) void proposeFor(nextUnproposed.id);
            }}
            className="rounded-lg bg-slate-900 px-4 py-2 font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
          >
            {proposingId !== null
              ? "提案中…"
              : nextUnproposed
                ? `未提案の最新記事に関連を提案（${nextUnproposed.title.slice(0, 20)}…）`
                : "すべての記事に提案済みです"}
          </button>
          <label className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={showCandidates}
              onChange={(e) => setShowCandidates(e.target.checked)}
            />
            候補（0.4〜0.6）を表示
          </label>
          {hideEdgeIds.length > 0 && (
            <button
              type="button"
              onClick={handleUnhideAll}
              className="rounded-lg border border-slate-300 px-3 py-1 text-sm dark:border-slate-700"
            >
              非表示を解除（{hideEdgeIds.length}件）
            </button>
          )}
        </div>
      )}

      {!loading && articles.length > 0 && (
        <KnowMap nodes={nodes} edges={visibleEdges} showCandidates={showCandidates} />
      )}

      {!loading && articles.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-lg font-bold">記事ごとの提案</h2>
          {articles.length < 2 ? (
            <p className="text-sm text-slate-600 dark:text-slate-300">
              関連の候補がありません。記事を2件以上保存してください。
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {articles.map((a) => {
                const count = edges.filter((e) => e.fromId === a.id).length;
                return (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{a.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {a.category}・関連{count}件
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={proposingId !== null}
                      onClick={() => void proposeFor(a.id)}
                      className="shrink-0 rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-50 dark:border-slate-700"
                    >
                      {proposingId === a.id ? "提案中…" : "関連を提案"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {!loading && edges.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-lg font-bold">関連の一覧</h2>
          <ul className="flex flex-col gap-2">
            {edges.map((e) => (
              <li
                key={e.id}
                className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700"
              >
                <p className="font-medium">
                  {(edgeTargets.get(e.fromId) ?? e.fromId)} →{" "}
                  {(edgeTargets.get(e.toId) ?? e.toId)}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {e.type}・{e.score.toFixed(2)}・
                  {classifyScore(e.score) === "connected" ? "接続" : "候補"}
                </p>
                <p className="mt-1">{e.reason}</p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleHideEdge(e.id)}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs dark:border-slate-700"
                  >
                    非表示
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmEdgeId(e.id)}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs dark:border-slate-700"
                  >
                    削除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDialog
        open={confirmEdgeId !== null}
        message="この関連を削除しますか？"
        onConfirm={() => {
          if (confirmEdgeId !== null) void handleDeleteEdge(confirmEdgeId);
          setConfirmEdgeId(null);
        }}
        onCancel={() => setConfirmEdgeId(null)}
      />
    </section>
  );
}
