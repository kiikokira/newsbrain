/**
 * サーバー専用: D1同期（pull/push・user_id分離）。
 * - D1無し（ローカル開発）では無効（単端末のDexieをそのまま使う）。
 * - 全文は扱わない（excerpt＋要約のみ）。サイズ上限で不正リクエスト防止。
 */
import { NextResponse } from "next/server";
import { requireUserId } from "../../../lib/auth/server";
import { getBinding } from "../../../lib/cloudflare/env";

interface D1Stmt {
  bind: (...args: unknown[]) => { run: () => Promise<unknown>; first: <T = Record<string, unknown>>() => Promise<T | null>; all: <T = Record<string, unknown>>() => Promise<{ results: T[] }> };
}
interface D1Like {
  prepare: (sql: string) => D1Stmt;
}
function getD1(): D1Like | null {
  return getBinding<D1Like>("DB");
}

const MAX_ARTICLES = 2000;
const MAX_ROWS = 5000;

function str(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  return v.slice(0, max);
}

export async function GET(request: Request) {
  const d1 = getD1();
  if (!d1) return NextResponse.json({ message: "デプロイ環境でのみ有効です" }, { status: 400 });
  const userId = await requireUserId(request);
  if (!userId) return NextResponse.json({ message: "ログインしてください" }, { status: 401 });
  try {
    const q = (sql: string) => d1.prepare(sql).bind(userId).all<Record<string, unknown>>();
    const [articles, terms, nodes, edges, quizzes, attempts, events, cats] = await Promise.all([
      d1.prepare("SELECT id,title,site,url,published_at,analyzed_at,saved_at,updated_at,category,excerpt_json,summary,points_json,background,fav,memo FROM articles WHERE user_id = ? OR user_id IS NULL ORDER BY saved_at DESC LIMIT 2000").bind(userId).all<Record<string, unknown>>(),
      q("SELECT id,article_id,term,level,explanation FROM terms WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,kind,label,category FROM nodes WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,from_id,to_id,type,reason,score FROM edges WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,article_id,type,question,choices_json,answer FROM quizzes WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,quiz_id,article_id,correct,score,reason,at FROM attempts WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,article_id,kind,due_at,level FROM learn_events WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      d1.prepare("SELECT name FROM categories LIMIT 100").bind().all<{ name: string }>(),
    ]);
    const mapArticle = (r: Record<string, unknown>) => ({
      id: String(r.id ?? ""),
      title: String(r.title ?? ""),
      ...(r.site ? { site: String(r.site) } : {}),
      ...(r.url ? { url: String(r.url) } : {}),
      publishedAt: (r.published_at as string | null) ?? null,
      ...(r.analyzed_at ? { analyzedAt: String(r.analyzed_at) } : {}),
      savedAt: String(r.saved_at ?? ""),
      updatedAt: String(r.updated_at ?? ""),
      category: String(r.category ?? "その他"),
      excerpt: safeJsonArray(r.excerpt_json),
      ...(r.summary ? { summary: String(r.summary) } : {}),
      ...(r.points_json ? { points: safeJsonArray(r.points_json) } : {}),
      ...(r.background ? { background: String(r.background) } : {}),
      fav: Number(r.fav ?? 0) === 1,
      memo: String(r.memo ?? ""),
    });
    return NextResponse.json({
      articles: (articles.results ?? []).map(mapArticle),
      categories: (cats.results ?? []).map((c) => ({ name: String(c.name) })),
      terms: (terms.results ?? []).map((r) => ({ id: String(r.id), articleId: String(r.article_id), term: String(r.term), level: String(r.level), explanation: String(r.explanation) })),
      nodes: (nodes.results ?? []).map((r) => ({ id: String(r.id), kind: String(r.kind), label: String(r.label), ...(r.category ? { category: String(r.category) } : {}) })),
      edges: (edges.results ?? []).map((r) => ({ id: String(r.id), fromId: String(r.from_id), toId: String(r.to_id), type: String(r.type), reason: String(r.reason), score: Number(r.score ?? 0) })),
      quizzes: (quizzes.results ?? []).map((r) => ({ id: String(r.id), articleId: String(r.article_id), type: String(r.type), question: String(r.question), ...(r.choices_json ? { choices: safeJsonArray(r.choices_json) } : {}), answer: String(r.answer) })),
      attempts: (attempts.results ?? []).map((r) => ({ id: String(r.id), quizId: String(r.quiz_id), articleId: String(r.article_id), correct: Number(r.correct) === 1, ...(r.score !== null && r.score !== undefined ? { score: Number(r.score) } : {}), ...(r.reason ? { reason: String(r.reason) } : {}), at: String(r.at) })),
      learnEvents: (events.results ?? []).map((r) => ({ id: String(r.id), articleId: String(r.article_id), kind: String(r.kind), dueAt: String(r.due_at), level: Number(r.level ?? 1) })),
    });
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 502 });
  }
}

function safeJsonArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string").slice(0, 10);
  if (typeof v !== "string" || v === "") return [];
  try {
    const p = JSON.parse(v);
    return Array.isArray(p) ? p.filter((x): x is string => typeof x === "string").slice(0, 10) : [];
  } catch {
    return [];
  }
}

export async function POST(request: Request) {
  const d1 = getD1();
  if (!d1) return NextResponse.json({ message: "デプロイ環境でのみ有効です" }, { status: 400 });
  const userId = await requireUserId(request);
  if (!userId) return NextResponse.json({ message: "ログインしてください" }, { status: 401 });
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }
  const articles = Array.isArray(body.articles) ? body.articles.slice(0, MAX_ARTICLES) : [];
  const categories = Array.isArray(body.categories) ? body.categories.slice(0, 100) : [];
  const terms = Array.isArray(body.terms) ? body.terms.slice(0, MAX_ROWS) : [];
  const nodes = Array.isArray(body.nodes) ? body.nodes.slice(0, MAX_ROWS) : [];
  const edges = Array.isArray(body.edges) ? body.edges.slice(0, MAX_ROWS) : [];
  const quizzes = Array.isArray(body.quizzes) ? body.quizzes.slice(0, MAX_ROWS) : [];
  const attempts = Array.isArray(body.attempts) ? body.attempts.slice(0, MAX_ROWS) : [];
  const learnEvents = Array.isArray(body.learnEvents) ? body.learnEvents.slice(0, MAX_ROWS) : [];
  try {
    for (const c of categories) {
      const name = str((c as Record<string, unknown>)?.name, 100);
      if (!name) continue;
      await d1.prepare("INSERT OR IGNORE INTO categories (name) VALUES (?)").bind(name).run();
    }
    for (const a of articles as Record<string, unknown>[]) {
      const id = str(a.id, 200);
      const title = str(a.title, 500);
      if (!id || !title) continue;
      await d1.prepare(
        "INSERT OR REPLACE INTO articles (id,title,site,url,published_at,analyzed_at,saved_at,updated_at,category,excerpt_json,summary,points_json,background,fav,memo,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(
        id, title,
        str(a.site, 500), str(a.url, 2000),
        str(a.publishedAt, 100), str(a.analyzedAt, 100),
        str(a.savedAt, 100) ?? new Date().toISOString(),
        str(a.updatedAt, 100) ?? new Date().toISOString(),
        str(a.category, 100) ?? "その他",
        JSON.stringify(safeJsonArray(a.excerpt)).slice(0, 8000),
        str(a.summary, 8000), JSON.stringify(safeJsonArray(a.points)).slice(0, 8000),
        str(a.background, 8000),
        a.fav ? 1 : 0, str(a.memo, 5000) ?? "",
        userId,
      ).run();
    }
    for (const t of terms as Record<string, unknown>[]) {
      const id = str(t.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO terms (id,article_id,term,level,explanation,user_id) VALUES (?,?,?,?,?,?)").bind(id, str(t.articleId, 200), str(t.term, 200), str(t.level, 50), str(t.explanation, 8000), userId).run();
    }
    for (const n of nodes as Record<string, unknown>[]) {
      const id = str(n.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO nodes (id,kind,label,category,user_id) VALUES (?,?,?,?,?)").bind(id, str(n.kind, 50), str(n.label, 500), str(n.category, 100), userId).run();
    }
    for (const e of edges as Record<string, unknown>[]) {
      const id = str(e.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO edges (id,from_id,to_id,type,reason,score,user_id) VALUES (?,?,?,?,?,?,?)").bind(id, str(e.fromId, 200), str(e.toId, 200), str(e.type, 50), str(e.reason, 500), Number(e.score ?? 0), userId).run();
    }
    for (const qz of quizzes as Record<string, unknown>[]) {
      const id = str(qz.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO quizzes (id,article_id,type,question,choices_json,answer,user_id) VALUES (?,?,?,?,?,?,?)").bind(id, str(qz.articleId, 200), str(qz.type, 50), str(qz.question, 2000), qz.choices ? JSON.stringify(safeJsonArray(qz.choices)).slice(0, 4000) : null, str(qz.answer, 2000), userId).run();
    }
    for (const at of attempts as Record<string, unknown>[]) {
      const id = str(at.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO attempts (id,quiz_id,article_id,correct,score,reason,at,user_id) VALUES (?,?,?,?,?,?,?,?)").bind(id, str(at.quizId, 200), str(at.articleId, 200), at.correct ? 1 : 0, typeof at.score === "number" ? at.score : null, str(at.reason, 2000), str(at.at, 100), userId).run();
    }
    for (const le of learnEvents as Record<string, unknown>[]) {
      const id = str(le.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO learn_events (id,article_id,kind,due_at,level,user_id) VALUES (?,?,?,?,?,?)").bind(id, str(le.articleId, 200), str(le.kind, 50), str(le.dueAt, 100), Number(le.level ?? 1), userId).run();
    }
    // ai_usageはクライアントから送らせない（サーバー記録のみ）。
    return NextResponse.json({ ok: true, articles: articles.length });
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 502 });
  }
}
