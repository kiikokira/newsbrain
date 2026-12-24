/**
 * サーバー専用: D1同期（pull/push・user_id分離）。
 * - D1無し（ローカル開発）では無効（単端末のDexieをそのまま使う）。
 * - 全文は扱わない（excerpt＋要約のみ）。サイズ上限で不正リクエスト防止。
 */
import { NextResponse } from "next/server";
import { requireUserId } from "../../../lib/auth/server";
import { getBinding } from "../../../lib/cloudflare/env";
import type { AttemptEntry, EssayKnowledgeEntry, QuizEntry } from "../../../lib/db";
import { ObjectiveQuizSchema, type ObjectiveQuiz } from "../../../lib/schemas";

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
    const [articles, terms, nodes, edges, quizzes, attempts, events, knowledge, cats] = await Promise.all([
      d1.prepare("SELECT id,title,site,url,published_at,analyzed_at,saved_at,updated_at,category,excerpt_json,summary,points_json,background,fav,memo FROM articles WHERE user_id = ? OR user_id IS NULL ORDER BY saved_at DESC LIMIT 2000").bind(userId).all<Record<string, unknown>>(),
      q("SELECT id,article_id,term,level,explanation FROM terms WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,kind,label,category FROM nodes WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,from_id,to_id,type,reason,score FROM edges WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,article_id,type,question,choices_json,answer,kind,axes_json,rubric_json,format,mode,skill,parent_quiz_id,origin,payload_json FROM quizzes WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,quiz_id,article_id,correct,score,reason,at,hold,total,max,confidence,root_quiz_id FROM attempts WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,article_id,kind,due_at,level FROM learn_events WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
      q("SELECT id,article_id,themes_json,problems_json,causes_json,fields_json,examples_json,solutions_json,transferable_json,fact_vs_inference,updated_at FROM essay_knowledge WHERE user_id = ? OR user_id IS NULL LIMIT 5000"),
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
      quizzes: (quizzes.results ?? []).map(mapQuizRow),
      attempts: (attempts.results ?? []).map(mapAttemptRow),
      learnEvents: (events.results ?? []).map((r) => ({ id: String(r.id), articleId: String(r.article_id), kind: String(r.kind), dueAt: String(r.due_at), level: Number(r.level ?? 1) })),
      essayKnowledge: (knowledge.results ?? []).map(mapKnowledgeRow),
    });
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 502 });
  }
}

/** D1 quizzes行→クライアントQuizEntry（旧行は新キーを付けず旧形のまま）。 */
export function mapQuizRow(r: Record<string, unknown>): QuizEntry {
  const format = nonEmptyString(r.format);
  const mode = nonEmptyString(r.mode);
  const skill = nonEmptyString(r.skill);
  const parentQuizId = nonEmptyString(r.parent_quiz_id);
  const originRaw = nonEmptyString(r.origin);
  const origin: QuizEntry["origin"] =
    originRaw === "transfer" || originRaw === "reuse" ? originRaw : undefined;
  const payload = parseObjectivePayload(r.payload_json);
  return {
    id: String(r.id ?? ""),
    articleId: String(r.article_id ?? ""),
    type: String(r.type ?? ""),
    question: String(r.question ?? ""),
    ...(r.choices_json ? { choices: safeJsonArray(r.choices_json) } : {}),
    answer: String(r.answer ?? ""),
    ...(typeof r.kind === "string" && r.kind !== "" ? { kind: r.kind } : {}),
    ...(r.axes_json ? { axes: safeJsonArray(r.axes_json) } : {}),
    ...(r.rubric_json ? { rubricHints: safeJsonRecord(r.rubric_json) } : {}),
    ...(format ? { format } : {}),
    ...(mode ? { mode } : {}),
    ...(skill ? { skill } : {}),
    ...(parentQuizId ? { parentQuizId } : {}),
    ...(origin ? { origin } : {}),
    ...(payload ? { payload } : {}),
  };
}

function nonEmptyString(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** D1 payload_json→ObjectiveQuiz（JSON不正・スキーマ不一致は無視）。 */
function parseObjectivePayload(v: unknown): ObjectiveQuiz | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  let raw: unknown = v;
  if (typeof v === "string") {
    try {
      raw = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  const parsed = ObjectiveQuizSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** D1 attempts行→クライアントAttemptEntry（旧行は新キーを付けず旧形のまま）。 */
export function mapAttemptRow(r: Record<string, unknown>): AttemptEntry {
  const rootQuizId = nonEmptyString(r.root_quiz_id);
  return {
    id: String(r.id ?? ""),
    quizId: String(r.quiz_id ?? ""),
    articleId: String(r.article_id ?? ""),
    correct: Number(r.correct) === 1,
    ...(r.score !== null && r.score !== undefined ? { score: Number(r.score) } : {}),
    ...(r.reason ? { reason: String(r.reason) } : {}),
    at: String(r.at ?? ""),
    ...(r.hold !== null && r.hold !== undefined ? { hold: Number(r.hold) === 1 } : {}),
    ...(r.total !== null && r.total !== undefined ? { total: Number(r.total) } : {}),
    ...(r.max !== null && r.max !== undefined ? { max: Number(r.max) } : {}),
    ...(typeof r.confidence === "string" && r.confidence !== "" ? { confidence: r.confidence } : {}),
    ...(rootQuizId ? { rootQuizId } : {}),
  };
}

/** D1 essay_knowledge行→クライアントEssayKnowledgeEntry。 */
export function mapKnowledgeRow(r: Record<string, unknown>): EssayKnowledgeEntry {
  return {
    id: String(r.id ?? ""),
    articleId: String(r.article_id ?? ""),
    themes: safeJsonArray(r.themes_json),
    problems: safeJsonArray(r.problems_json),
    causes: safeJsonArray(r.causes_json),
    fields: safeJsonArray(r.fields_json),
    examples: safeJsonObjects(r.examples_json)
      .map((o) => ({ text: String(o.text ?? ""), provenance: String(o.provenance ?? "") }))
      .filter((e) => e.text !== ""),
    solutions: safeJsonObjects(r.solutions_json)
      .map((o) => ({ text: String(o.text ?? ""), merits: String(o.merits ?? ""), demerits: String(o.demerits ?? "") }))
      .filter((s) => s.text !== ""),
    transferable: safeJsonArray(r.transferable_json),
    factVsInference: typeof r.fact_vs_inference === "string" ? r.fact_vs_inference : "",
    updatedAt: typeof r.updated_at === "string" ? r.updated_at : "",
  };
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

/** JSONオブジェクト（文字列値のみ・最大10件）をRecord化する。rubricHints用。 */
function safeJsonRecord(v: unknown): Record<string, string> {
  let p: unknown = v;
  if (typeof v === "string") {
    if (v === "") return {};
    try {
      p = JSON.parse(v);
    } catch {
      return {};
    }
  }
  if (!p || typeof p !== "object" || Array.isArray(p)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(p as Record<string, unknown>).slice(0, 10)) {
    if (typeof val === "string" && val !== "") out[k.slice(0, 50)] = val.slice(0, 500);
  }
  return out;
}

/** JSONオブジェクト配列（最大20件）をそのまま返す。知識examples/solutions用。 */
function safeJsonObjects(v: unknown): Record<string, unknown>[] {
  let p: unknown = v;
  if (typeof v === "string") {
    if (v === "") return [];
    try {
      p = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(p)) return [];
  return p
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
    .slice(0, 20);
}

/** payloadの1問上限（文字数）。超える場合は切り詰めず保存しない。 */
const MAX_PAYLOAD_CHARS = 100_000;

function payloadJsonParam(payload: unknown): string | null {
  if (payload === undefined || payload === null) return null;
  try {
    const json = JSON.stringify(payload);
    if (typeof json !== "string" || json.length > MAX_PAYLOAD_CHARS) return null;
    return json;
  } catch {
    return null;
  }
}

/** quizzes pushのbind値（SQLの列順と対応）。末尾はuser_id。 */
export function quizPushParams(qz: Record<string, unknown>, userId: string): unknown[] {
  return [
    str(qz.id, 200),
    str(qz.articleId, 200),
    str(qz.type, 50),
    str(qz.question, 2000),
    qz.choices ? JSON.stringify(safeJsonArray(qz.choices)).slice(0, 4000) : null,
    str(qz.answer, 2000),
    str(qz.kind, 50),
    qz.axes ? JSON.stringify(safeJsonArray(qz.axes)).slice(0, 2000) : null,
    qz.rubricHints && typeof qz.rubricHints === "object" ? JSON.stringify(safeJsonRecord(qz.rubricHints)).slice(0, 4000) : null,
    str(qz.format, 50),
    str(qz.mode, 20),
    str(qz.skill, 20),
    str(qz.parentQuizId, 200),
    str(qz.origin, 20),
    payloadJsonParam(qz.payload),
    userId,
  ];
}

/** attempts pushのbind値（SQLの列順と対応）。末尾はuser_id。 */
export function attemptPushParams(at: Record<string, unknown>, userId: string): unknown[] {
  return [
    str(at.id, 200),
    str(at.quizId, 200),
    str(at.articleId, 200),
    at.correct ? 1 : 0,
    typeof at.score === "number" ? at.score : null,
    str(at.reason, 2000),
    str(at.at, 100),
    at.hold ? 1 : 0,
    typeof at.total === "number" ? at.total : null,
    typeof at.max === "number" ? at.max : null,
    str(at.confidence, 20),
    str(at.rootQuizId, 200),
    userId,
  ];
}

/** essay_knowledge pushのbind値（SQLの列順と対応）。末尾はuser_id。 */
export function knowledgePushParams(k: Record<string, unknown>, userId: string): unknown[] {
  return [
    str(k.id, 200),
    str(k.articleId, 200),
    JSON.stringify(safeJsonArray(k.themes)).slice(0, 4000),
    JSON.stringify(safeJsonArray(k.problems)).slice(0, 4000),
    JSON.stringify(safeJsonArray(k.causes)).slice(0, 4000),
    JSON.stringify(safeJsonArray(k.fields)).slice(0, 4000),
    JSON.stringify(safeJsonObjects(k.examples)).slice(0, 8000),
    JSON.stringify(safeJsonObjects(k.solutions)).slice(0, 8000),
    JSON.stringify(safeJsonArray(k.transferable)).slice(0, 4000),
    str(k.factVsInference, 4000),
    str(k.updatedAt, 100) ?? new Date().toISOString(),
    userId,
  ];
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
  const essayKnowledge = Array.isArray(body.essayKnowledge) ? body.essayKnowledge.slice(0, MAX_ROWS) : [];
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
      await d1.prepare("INSERT OR REPLACE INTO quizzes (id,article_id,type,question,choices_json,answer,kind,axes_json,rubric_json,format,mode,skill,parent_quiz_id,origin,payload_json,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(...quizPushParams(qz, userId)).run();
    }
    for (const at of attempts as Record<string, unknown>[]) {
      const id = str(at.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO attempts (id,quiz_id,article_id,correct,score,reason,at,hold,total,max,confidence,root_quiz_id,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(...attemptPushParams(at, userId)).run();
    }
    for (const le of learnEvents as Record<string, unknown>[]) {
      const id = str(le.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO learn_events (id,article_id,kind,due_at,level,user_id) VALUES (?,?,?,?,?,?)").bind(id, str(le.articleId, 200), str(le.kind, 50), str(le.dueAt, 100), Number(le.level ?? 1), userId).run();
    }
    for (const k of essayKnowledge as Record<string, unknown>[]) {
      const id = str(k.id, 200);
      if (!id) continue;
      await d1.prepare("INSERT OR REPLACE INTO essay_knowledge (id,article_id,themes_json,problems_json,causes_json,fields_json,examples_json,solutions_json,transferable_json,fact_vs_inference,updated_at,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(...knowledgePushParams(k, userId)).run();
    }
    // ai_usageはクライアントから送らせない（サーバー記録のみ）。
    return NextResponse.json({ ok: true, articles: articles.length });
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 502 });
  }
}
