/**
 * 記事Repository。Dexieへの出入りはここに隔離し、
 * 将来Supabase等への差替を可能にする。
 * 全文は永続化しない（抜粋500字×3件＋要約のみ）。
 */
import { db } from "../db";
import { ArticleSchema, type Article } from "../validate";

export type ArticleSort = "newest" | "oldest" | "title";

export interface ListFilter {
  q?: string;
  category?: string;
  sort?: ArticleSort;
  fav?: boolean;
}

export interface SaveArticleInput {
  title: string;
  site?: string;
  url?: string;
  publishedAt?: string | null;
  analyzedAt?: string;
  category?: string;
  excerpt?: string[];
  excerptTotalChars?: number;
  summary?: string;
  points?: string[];
  background?: string;
  fav?: boolean;
  memo?: string;
  /** 全文が混入しても保存しない（破棄）。 */
  body?: unknown;
  fullText?: unknown;
  text?: unknown;
}

function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `a-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

/** IndexedDBなしで使える純粋絞込・整列（テスト・将来のretrieveで再利用）。 */
export function filterArticles(articles: Article[], filter: ListFilter = {}): Article[] {
  const q = (filter.q ?? "").trim().toLowerCase();
  const sort: ArticleSort = filter.sort ?? "newest";
  const result = articles.filter((a) => {
    if (filter.fav === true && !a.fav) return false;
    if (filter.category && filter.category !== "すべて" && a.category !== filter.category) return false;
    if (q !== "") {
      const hay = [a.title, a.summary ?? "", a.memo ?? "", ...(a.excerpt ?? [])]
        .join("\n")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  result.sort((x, y) => {
    if (sort === "title") return x.title.localeCompare(y.title, "ja");
    if (sort === "oldest") return x.savedAt < y.savedAt ? -1 : x.savedAt > y.savedAt ? 1 : 0;
    return x.savedAt < y.savedAt ? 1 : x.savedAt > y.savedAt ? -1 : 0;
  });
  return result;
}

export async function saveArticle(input: SaveArticleInput): Promise<Article> {
  // 全文フィールドは明示的に落とす。
  const { body: _body, fullText: _fullText, text: _text, ...rest } = input;
  const now = new Date().toISOString();
  const record = ArticleSchema.parse({
    id: newId(),
    savedAt: now,
    updatedAt: now,
    ...rest,
    category: rest.category ?? "その他",
    excerpt: rest.excerpt ?? [],
    fav: rest.fav ?? false,
    memo: rest.memo ?? "",
    title: rest.title,
  });
  await db.articles.put(record);
  return record;
}

export async function listArticles(filter: ListFilter = {}): Promise<Article[]> {
  const all = await db.articles.toArray();
  return filterArticles(all, filter);
}

export async function getArticle(id: string): Promise<Article | null> {
  const found = await db.articles.get(id);
  return found ?? null;
}

export async function deleteArticle(id: string): Promise<void> {
  await db.transaction("rw", [db.articles, db.terms, db.quizzes], async () => {
    await db.articles.delete(id);
    await db.terms.where("articleId").equals(id).delete();
    await db.quizzes.where("articleId").equals(id).delete();
  });
}

export async function updateMemo(id: string, memo: string): Promise<Article> {
  const current = await db.articles.get(id);
  if (!current) throw new Error("記事が見つかりません");
  const updated = ArticleSchema.parse({
    ...current,
    memo,
    updatedAt: new Date().toISOString(),
  });
  await db.articles.put(updated);
  return updated;
}

export async function toggleFav(id: string): Promise<Article> {
  const current = await db.articles.get(id);
  if (!current) throw new Error("記事が見つかりません");
  const updated: Article = {
    ...current,
    fav: !current.fav,
    updatedAt: new Date().toISOString(),
  };
  await db.articles.put(updated);
  return updated;
}
