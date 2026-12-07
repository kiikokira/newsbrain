/**
 * 保存記事の grounded 検索（クライアント安全: 純粋関数と定数のみ）。
 * キーワード一致・カテゴリ一致・新しさだけで順位付けし、
 * Embedding や外部検索は使わない。回答の根拠は最大5件の記事IDに限る。
 */
import type { Article } from "./validate";

/** retrieve の既定件数。 */
export const RETRIEVE_DEFAULT_LIMIT = 5;
/** 根拠として同梱できる最大件数。 */
export const RETRIEVE_MAX_LIMIT = 5;
/** 今日のおすすめの最大件数。 */
export const TODAY_PICKS_MAX = 3;

function normalizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.normalize("NFKC").toLowerCase().trim();
}

/**
 * 質問文をキーワード列に分ける。空白・句読点区切りで切り出し、
 * 重複除去して最大10件にする。空質問は空配列。
 */
export function tokenizeQuery(query: string): string[] {
  const normalized = normalizeText(query);
  if (normalized === "") return [];
  const parts = normalized.split(/[\s、，。,．.・/／|｜;；:：!！?？「」『』（）()［\[\]【】]+/);
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of parts) {
    const token = part.trim();
    if (token === "" || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
    if (tokens.length >= 10) break;
  }
  return tokens;
}

function excerptHay(article: Article): string {
  return normalizeText((article.excerpt ?? []).join("\n"));
}

/**
 * 記事の関連スコア。タイトル一致3点・要約一致2点・カテゴリ一致2点・
 * 抜粋/メモ一致1点（各トークン毎）。新しさはスコアに含めず、
 * 同点時の savedAt 降順で反映する。
 */
export function scoreArticle(article: Article, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const title = normalizeText(article.title);
  const summary = normalizeText(article.summary ?? "");
  const category = normalizeText(article.category);
  const excerpt = excerptHay(article);
  const memo = normalizeText(article.memo ?? "");
  let score = 0;
  for (const token of tokens) {
    if (token === "") continue;
    if (title.includes(token)) score += 3;
    if (summary !== "" && summary.includes(token)) score += 2;
    if (
      category !== "" &&
      (category.includes(token) || token.includes(category))
    ) {
      score += 2;
    }
    if (excerpt !== "" && excerpt.includes(token)) score += 1;
    if (memo !== "" && memo.includes(token)) score += 1;
  }
  return score;
}

function compareNewest(a: Article, b: Article): number {
  if (a.savedAt === b.savedAt) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return a.savedAt < b.savedAt ? 1 : -1;
}

function clampLimit(limit: number): number {
  if (!Number.isFinite(limit)) return RETRIEVE_DEFAULT_LIMIT;
  const floored = Math.floor(limit);
  if (floored < 1) return 1;
  if (floored > RETRIEVE_MAX_LIMIT) return RETRIEVE_MAX_LIMIT;
  return floored;
}

/**
 * 保存記事から質問に関連する最大5件を返す。関連度降順・同点は新着順。
 * キーワードが空なら新着順、一致がなければ空配列。
 */
export function retrieve(
  articles: Article[],
  query: string,
  limit: number = RETRIEVE_DEFAULT_LIMIT,
): Article[] {
  const list = Array.isArray(articles) ? [...articles] : [];
  const max = clampLimit(limit);
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) {
    list.sort(compareNewest);
    return list.slice(0, max);
  }
  const scored = list
    .map((article) => ({ article, score: scoreArticle(article, tokens) }))
    .filter((entry) => entry.score > 0);
  scored.sort((x, y) => {
    if (y.score !== x.score) return y.score - x.score;
    return compareNewest(x.article, y.article);
  });
  return scored.slice(0, max).map((entry) => entry.article);
}

/**
 * 今日のおすすめ: 新着順に最大3件。ホームの提案欄で使う。
 */
export function todayPicks(
  articles: Article[],
  count: number = TODAY_PICKS_MAX,
): Article[] {
  const list = Array.isArray(articles) ? [...articles] : [];
  const max = Number.isFinite(count)
    ? Math.max(0, Math.min(Math.floor(count), TODAY_PICKS_MAX))
    : TODAY_PICKS_MAX;
  list.sort(compareNewest);
  return list.slice(0, max);
}

/** カテゴリ別の件数。件数降順・同点は名前順。 */
export function countByCategory(
  articles: Article[],
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const article of Array.isArray(articles) ? articles : []) {
    const name = (article.category ?? "").trim() || "その他";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
}

/** サーバー prompt 用に最大5件の要約付き文脈を作る（全文は含めない）。 */
export function toGroundedContext(
  articles: Article[],
): { id: string; title: string; summary: string }[] {
  return (Array.isArray(articles) ? articles : [])
    .slice(0, RETRIEVE_MAX_LIMIT)
    .map((a) => ({
      id: a.id,
      title: a.title.slice(0, 200),
      summary: (a.summary ?? (a.excerpt ?? [])[0] ?? "").slice(0, 800),
    }));
}
