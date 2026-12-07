"use client";

/**
 * 知識マップのSVG表示。ズーム/ドラッグ/クリック詳細に対応する。
 * ノードはカテゴリ色、辺は0.6以上=実線（接続）・0.4〜0.6=破線（候補）。
 * 空（ノード0件・辺0件）でも案内文を表示する。
 */
import { useMemo, useRef, useState } from "react";
import {
  CANDIDATE_THRESHOLD,
  CONNECT_THRESHOLD,
  GRAPH_HEIGHT,
  GRAPH_WIDTH,
  buildGraph,
  classifyScore,
  type GraphEdgeInput,
  type GraphNodeInput,
} from "../lib/graph";

export interface KnowMapNode extends GraphNodeInput {}
export interface KnowMapEdge extends GraphEdgeInput {}

interface KnowMapProps {
  nodes: KnowMapNode[];
  edges: KnowMapEdge[];
  /** falseで候補（0.4〜0.6）を非表示にする。既定true。 */
  showCandidates?: boolean;
}

interface View {
  x: number;
  y: number;
  k: number;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;

function clampZoom(k: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, k));
}

export default function KnowMap({ nodes, edges, showCandidates = true }: KnowMapProps) {
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  const graph = useMemo(() => buildGraph(nodes, edges), [nodes, edges]);
  const nodeById = useMemo(() => {
    const map = new Map<string, (typeof graph.nodes)[number]>();
    for (const n of graph.nodes) map.set(n.id, n);
    return map;
  }, [graph]);

  const visibleEdges = useMemo(
    () =>
      graph.edges.filter((e) =>
        showCandidates ? true : classifyScore(e.score) !== "candidate",
      ),
    [graph, showCandidates],
  );

  const selected = selectedId ? (nodeById.get(selectedId) ?? null) : null;
  const selectedEdges = useMemo(() => {
    if (!selectedId) return [];
    return visibleEdges.filter((e) => e.fromId === selectedId || e.toId === selectedId);
  }, [visibleEdges, selectedId]);

  function zoomBy(factor: number) {
    setView((v) => ({ ...v, k: clampZoom(v.k * factor) }));
  }

  function resetView() {
    setView({ x: 0, y: 0, k: 1 });
  }

  if (nodes.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 p-4 text-sm dark:border-slate-700">
        <p className="text-slate-600 dark:text-slate-300">
          まだ保存された記事がありません。「分析」画面で記事を取り込み、保存してください。保存するとここにマップが表示されます。
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button
          type="button"
          onClick={() => zoomBy(1.25)}
          aria-label="拡大"
          className="rounded-lg border border-slate-300 px-3 py-1 dark:border-slate-700"
        >
          ＋
        </button>
        <button
          type="button"
          onClick={() => zoomBy(0.8)}
          aria-label="縮小"
          className="rounded-lg border border-slate-300 px-3 py-1 dark:border-slate-700"
        >
          －
        </button>
        <button
          type="button"
          onClick={resetView}
          className="rounded-lg border border-slate-300 px-3 py-1 dark:border-slate-700"
        >
          リセット
        </button>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          ドラッグで移動・ホイールでズーム・ノードをクリックで詳細
        </span>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
        <svg
          role="img"
          aria-label="知識マップ"
          viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`}
          className="h-96 w-full touch-none select-none bg-white dark:bg-slate-950"
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture?.(e.pointerId);
            dragRef.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            setView((v) => ({ ...v, x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) }));
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.1 : 0.9;
            setView((v) => ({ ...v, k: clampZoom(v.k * factor) }));
          }}
        >
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {visibleEdges.map((e, i) => {
              const a = nodeById.get(e.fromId);
              const b = nodeById.get(e.toId);
              if (!a || !b) return null;
              const candidate = classifyScore(e.score) === "candidate";
              return (
                <g key={e.id ?? `${e.fromId}-${e.toId}-${i}`}>
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={candidate ? "#a78bfa" : "#64748b"}
                    strokeWidth={candidate ? 1.5 : 2.5}
                    strokeDasharray={candidate ? "6 4" : undefined}
                    opacity={0.85}
                  >
                    <title>{`${e.type}（${e.score.toFixed(2)}）: ${e.reason}`}</title>
                  </line>
                  <text
                    x={(a.x + b.x) / 2}
                    y={(a.y + b.y) / 2 - 4}
                    textAnchor="middle"
                    fontSize={10}
                    fill="currentColor"
                    className="fill-slate-500 dark:fill-slate-400"
                  >
                    {e.type}
                  </text>
                </g>
              );
            })}
            {graph.nodes.map((n) => {
              const active = n.id === selectedId;
              return (
                <g
                  key={n.id}
                  transform={`translate(${n.x} ${n.y})`}
                  onClick={() => setSelectedId((prev) => (prev === n.id ? null : n.id))}
                  className="cursor-pointer"
                >
                  <title>{`${n.label}${n.category ? `（${n.category}）` : ""}`}</title>
                  <circle
                    r={active ? 18 : 14}
                    fill={n.color}
                    stroke={active ? "#0f172a" : "#ffffff"}
                    strokeWidth={active ? 3 : 2}
                    opacity={0.9}
                  />
                  <text
                    y={30}
                    textAnchor="middle"
                    fontSize={11}
                    fill="currentColor"
                    className="fill-slate-700 dark:fill-slate-200"
                  >
                    {n.label.length > 10 ? `${n.label.slice(0, 10)}…` : n.label}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {visibleEdges.length === 0 && (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          関連はまだありません。記事が2件以上ある状態で「関連を提案」を押すと、AIが関連を提案します（0.6以上で接続・0.4〜0.6は候補・0.4未満は破棄）。
        </p>
      )}

      <div className="flex flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span>
          実線: 接続（0.6以上）
        </span>
        <span>
          破線: 候補（0.4〜0.6）
        </span>
        <span>
          閾値: 接続 {CONNECT_THRESHOLD} / 候補 {CANDIDATE_THRESHOLD}
        </span>
      </div>

      {selected && (
        <div
          role="status"
          className="rounded-lg border border-slate-300 p-4 text-sm dark:border-slate-700"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-bold">{selected.label}</p>
              {selected.category && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  カテゴリ: {selected.category}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs dark:border-slate-700"
            >
              閉じる
            </button>
          </div>
          {selectedEdges.length === 0 ? (
            <p className="mt-2 text-slate-600 dark:text-slate-300">
              この記事への関連はまだありません。
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {selectedEdges.map((e, i) => {
                const otherId = e.fromId === selected.id ? e.toId : e.fromId;
                const other = nodeById.get(otherId);
                return (
                  <li
                    key={e.id ?? `${e.fromId}-${e.toId}-${i}`}
                    className="rounded-lg bg-slate-100 p-2 dark:bg-slate-800"
                  >
                    <p className="font-medium">
                      {other?.label ?? otherId}（{e.type}・{e.score.toFixed(2)}）
                    </p>
                    <p className="mt-1">{e.reason}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
