/**
 * 知識マップのグラフ構築・フィルタ（クライアント安全: 純粋関数と定数のみ）。
 * Ollama通信は含まない。関連提案は `POST /api/analyze/relations` を使う。
 *
 * 閾値: 0.6以上=接続、0.4〜0.6=候補、0.4未満=破棄。
 * `filterEdges` は破棄閾値（0.4未満を落とす）を実装する。
 * 接続/候補の区別は `classifyScore`・`splitEdges` で行う。
 */

export const CONNECT_THRESHOLD = 0.6;
export const CANDIDATE_THRESHOLD = 0.4;

export const GRAPH_WIDTH = 600;
export const GRAPH_HEIGHT = 400;

export interface GraphNodeInput {
  id: string;
  label: string;
  category?: string;
  kind?: string;
}

export interface GraphEdgeInput {
  fromId: string;
  toId: string;
  type: string;
  reason: string;
  score: number;
  id?: string;
}

export type EdgeClass = "connected" | "candidate" | "dropped";

export interface PositionedNode extends GraphNodeInput {
  x: number;
  y: number;
  color: string;
}

export interface BuiltGraph {
  nodes: PositionedNode[];
  edges: GraphEdgeInput[];
}

const PALETTE = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#16a34a",
  "#0891b2",
  "#ea580c",
  "#db2777",
  "#65a30d",
] as const;

/** 既定カテゴリ8種の固定色（DEFAULT_CATEGORIESの順序に対応）。 */
const CATEGORY_COLORS: Record<string, string> = {
  "AI・テクノロジー": PALETTE[0],
  "経済・金融": PALETTE[1],
  "政治・国際": PALETTE[2],
  "環境・エネルギー": PALETTE[3],
  "科学・医学": PALETTE[4],
  "社会問題": PALETTE[5],
  ビジネス: PALETTE[6],
  その他: PALETTE[7],
};

/** カテゴリ名から表示色を決める。未知名はハッシュでパレットに割当てる。 */
export function categoryColor(category?: string): string {
  const name = (category ?? "").trim();
  if (name !== "" && name in CATEGORY_COLORS) return CATEGORY_COLORS[name];
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (Math.imul(hash, 31) + name.charCodeAt(i)) | 0;
  }
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

/** スコアを接続/候補/破棄に分類する。非数値は破棄扱い。 */
export function classifyScore(score: number): EdgeClass {
  if (!Number.isFinite(score)) return "dropped";
  if (score >= CONNECT_THRESHOLD) return "connected";
  if (score >= CANDIDATE_THRESHOLD) return "candidate";
  return "dropped";
}

/**
 * 辺の破棄フィルタ。scoreが0.4未満（非数値含む）を落とし、
 * 0.4以上（接続＋候補）を残す。入力順序を保ち、入力は変更しない。
 */
export function filterEdges<T extends { score: number }>(edges: T[]): T[] {
  if (!Array.isArray(edges)) return [];
  return edges.filter((e) => classifyScore(e?.score) !== "dropped");
}

/** 辺を接続と候補に分ける（破棄分は落とす）。 */
export function splitEdges<T extends { score: number }>(edges: T[]): {
  connected: T[];
  candidates: T[];
} {
  const kept = filterEdges(edges);
  return {
    connected: kept.filter((e) => classifyScore(e.score) === "connected"),
    candidates: kept.filter((e) => classifyScore(e.score) === "candidate"),
  };
}

/**
 * ノードを円配置したグラフを作る。破棄対象の辺（0.4未満）と
 * 存在しないノードを指す辺は落とす。ノード順はid昇順で確定させる。
 */
export function buildGraph(
  nodes: GraphNodeInput[],
  edges: GraphEdgeInput[],
): BuiltGraph {
  const list = Array.isArray(nodes) ? [...nodes] : [];
  list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ids = new Set(list.map((n) => n.id));
  const visibleEdges = filterEdges(Array.isArray(edges) ? edges : []).filter(
    (e) => ids.has(e.fromId) && ids.has(e.toId) && e.fromId !== e.toId,
  );

  const cx = GRAPH_WIDTH / 2;
  const cy = GRAPH_HEIGHT / 2;
  const radius = 150;
  const positioned: PositionedNode[] = list.map((n, i) => {
    if (list.length === 1) {
      return { ...n, x: cx, y: cy, color: categoryColor(n.category) };
    }
    const angle = (2 * Math.PI * i) / list.length - Math.PI / 2;
    return {
      ...n,
      x: Math.round((cx + radius * Math.cos(angle)) * 10) / 10,
      y: Math.round((cy + radius * Math.sin(angle)) * 10) / 10,
      color: categoryColor(n.category),
    };
  });
  return { nodes: positioned, edges: visibleEdges };
}
