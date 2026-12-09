/**
 * クライアント専用: Dexie（キャッシュ）とD1（正本）の同期。
 * - ローカル開発（/api/auth/me が mode:local）では何もしない。
 * - デプロイ後のみログイン→push/pullが有効。
 */
import { db } from "../db";

export interface SyncStatus {
  mode: "local" | "d1";
  initialized: boolean;
  user: string | null;
}

export async function fetchMe(): Promise<SyncStatus> {
  const res = await fetch("/api/auth/me", { cache: "no-store" });
  if (!res.ok) throw new Error("確認できませんでした");
  const d = (await res.json()) as { mode?: string; initialized?: boolean; user?: string | null };
  if (d.mode === "local") return { mode: "local", initialized: true, user: "local" };
  return { mode: "d1", initialized: !!d.initialized, user: d.user ?? null };
}

export async function setupPassword(password: string): Promise<void> {
  const res = await fetch("/api/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const d = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(d?.message ?? "登録できませんでした");
  }
}

export async function login(password: string): Promise<void> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const d = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(d?.message ?? "ログインできませんでした");
  }
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
}

export async function pushAll(): Promise<number> {
  const [articles, categories, terms, nodes, edges, quizzes, attempts, learnEvents, essayKnowledge] = await Promise.all([
    db.articles.toArray(),
    db.categories.toArray(),
    db.terms.toArray(),
    db.nodes.toArray(),
    db.edges.toArray(),
    db.quizzes.toArray(),
    db.attempts.toArray(),
    db.learnEvents.toArray(),
    db.essayKnowledge.toArray(),
  ]);
  const res = await fetch("/api/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ articles, categories, terms, nodes, edges, quizzes, attempts, learnEvents, essayKnowledge }),
  });
  if (res.status === 401) throw new Error("ログインしてください");
  if (!res.ok) throw new Error("同期できませんでした");
  return articles.length;
}

export async function pullAll(): Promise<number> {
  const res = await fetch("/api/sync", { cache: "no-store" });
  if (res.status === 401) throw new Error("ログインしてください");
  if (!res.ok) throw new Error("取得できませんでした");
  const d = (await res.json()) as {
    articles?: unknown[];
    categories?: unknown[];
    terms?: unknown[];
    nodes?: unknown[];
    edges?: unknown[];
    quizzes?: unknown[];
    attempts?: unknown[];
    learnEvents?: unknown[];
    essayKnowledge?: unknown[];
  };
  const articles = Array.isArray(d.articles) ? d.articles : [];
  await db.transaction("rw", [db.articles, db.categories, db.terms, db.nodes, db.edges, db.quizzes, db.attempts, db.learnEvents, db.essayKnowledge], async () => {
    if (Array.isArray(d.categories)) await db.categories.bulkPut(d.categories as never[]);
    if (articles.length > 0) await db.articles.bulkPut(articles as never[]);
    if (Array.isArray(d.terms)) await db.terms.bulkPut(d.terms as never[]);
    if (Array.isArray(d.nodes)) await db.nodes.bulkPut(d.nodes as never[]);
    if (Array.isArray(d.edges)) await db.edges.bulkPut(d.edges as never[]);
    if (Array.isArray(d.quizzes)) await db.quizzes.bulkPut(d.quizzes as never[]);
    if (Array.isArray(d.attempts)) await db.attempts.bulkPut(d.attempts as never[]);
    if (Array.isArray(d.learnEvents)) await db.learnEvents.bulkPut(d.learnEvents as never[]);
    if (Array.isArray(d.essayKnowledge)) await db.essayKnowledge.bulkPut(d.essayKnowledge as never[]);
  });
  return articles.length;
}
