/**
 * Dexie 永続化層。DB名 `newsbrain` はTask 2の設定画面と共有する。
 * settingsストアは out-of-line キー（`''`）で Task 2 の生IndexedDB
 * （createObjectStore("settings")＋put(value, "ollama")）と互換にし、
 * ollama設定はキー "ollama"、他は分離キーで共存させる。
 * 既存v1（settingsのみ）からの移行のためスキーマ版は4とする。
 * v3: attempts に hold/total/max/confidence、essayKnowledge 新設。
 * v4: quizzes に parentQuizId インデックス追加、objective問題の任意フィールド対応。
 * quizzes の kind/axes/rubricHints は旧カード互換のため全て任意。
 */
import Dexie, { type Table } from "dexie";
import { z } from "zod";
import { ExportSchema, type Article, type Category } from "./validate";
import type { ObjectiveQuiz } from "./schemas";

export const DB_NAME = "newsbrain";
export const DB_VERSION = 4;

/** 既定カテゴリ8種（設計書§5準拠）。 */
export const DEFAULT_CATEGORIES = [
  "AI・テクノロジー",
  "経済・金融",
  "政治・国際",
  "環境・エネルギー",
  "科学・医学",
  "社会問題",
  "ビジネス",
  "その他",
] as const;

export interface TermEntry {
  id: string;
  articleId: string;
  term: string;
  level: string;
  explanation: string;
}

export interface NodeEntry {
  id: string;
  kind: "article" | "term";
  label: string;
  category?: string;
}

export interface EdgeEntry {
  id: string;
  fromId: string;
  toId: string;
  type: string;
  reason: string;
  score: number;
}

export interface QuizEntry {
  id: string;
  articleId: string;
  type: string;
  question: string;
  /** choice型の選択肢。旧データには無いため任意。 */
  choices?: string[];
  answer: string;
  /** essay問題の種別（discovery/analysis/proposal）。旧カードには無いため任意。 */
  kind?: string;
  /** essay問題の採点観点。旧カードには無いため任意。 */
  axes?: string[];
  /** essay問題の観点別ルーブリック。旧カードには無いため任意。 */
  rubricHints?: Record<string, string>;
  /** objective問題の形式ID。旧カードには無いため任意。 */
  format?: string;
  /** objective問題の操作モード（choice/order/classify/match/relation）。旧カードには無いため任意。 */
  mode?: string;
  /** objective問題の小論文スキル。旧カードには無いため任意。 */
  skill?: string;
  /** objective問題の完全な構造化データ。旧カードには無いため任意。 */
  payload?: ObjectiveQuiz;
  /** 転用問題のとき、元のルート問題ID。旧カード・ルートには無いため任意。 */
  parentQuizId?: string;
  /** 転用問題の由来。ルートには付けない。 */
  origin?: "transfer" | "reuse";
}

export interface AttemptEntry {
  id: string;
  quizId: string;
  articleId: string;
  correct: boolean;
  score?: number;
  reason?: string;
  at: string;
  /** essay採点の保留（軸差≧2・confidence=low等）。旧レコードには無いため任意。 */
  hold?: boolean;
  /** essay採点の合計点（synth内訳から再計算）。旧レコードには無いため任意。 */
  total?: number;
  /** essay採点の満点（観点数×4）。旧レコードには無いため任意。 */
  max?: number;
  /** essay採点の自信度（high/medium/low）。旧レコードには無いため任意。 */
  confidence?: string;
  /** objective試行のSRS管理単位であるルート問題ID。旧レコードには無いため任意。 */
  rootQuizId?: string;
}

/** essay知識レコード（Task 7の知識APIが書き込む。D1表 `essay_knowledge` と同型）。 */
export interface EssayKnowledgeEntry {
  id: string;
  articleId: string;
  themes: string[];
  problems: string[];
  causes: string[];
  fields: string[];
  examples: { text: string; provenance: string }[];
  solutions: { text: string; merits: string; demerits: string }[];
  transferable: string[];
  factVsInference: string;
  updatedAt: string;
}

export interface LearnEvent {
  id: string;
  articleId: string;
  kind: string;
  dueAt: string;
  level: number;
}

export class NewsbrainDB extends Dexie {
  articles!: Table<Article, string>;
  terms!: Table<TermEntry, string>;
  nodes!: Table<NodeEntry, string>;
  edges!: Table<EdgeEntry, string>;
  quizzes!: Table<QuizEntry, string>;
  attempts!: Table<AttemptEntry, string>;
  learnEvents!: Table<LearnEvent, string>;
  essayKnowledge!: Table<EssayKnowledgeEntry, string>;
  /** out-of-lineキー。ollama設定("ollama")と他設定が共存する。 */
  settings!: Table<unknown, string>;
  categories!: Table<Category, string>;

  constructor() {
    super(DB_NAME);
    this.version(DB_VERSION).stores({
      articles: "id, savedAt, updatedAt, category, fav",
      terms: "id, articleId",
      nodes: "id, kind",
      edges: "id, fromId, toId",
      quizzes: "id, articleId, parentQuizId",
      attempts: "id, quizId, at",
      learnEvents: "id, articleId, dueAt",
      essayKnowledge: "id, articleId",
      settings: "",
      categories: "name",
    });
  }
}

export const db = new NewsbrainDB();

/** 既定カテゴリ8種を空のときだけ投入する。 */
export async function ensureSeeded(): Promise<void> {
  const count = await db.categories.count();
  if (count === 0) {
    await db.categories.bulkPut(DEFAULT_CATEGORIES.map((name) => ({ name })));
  }
}

/** 全データをJSON文字列で書き出す（記事＋カテゴリ＋essay知識、全文は持たない）。 */
export async function exportJSON(): Promise<string> {
  const [articles, categories, essayKnowledge] = await Promise.all([
    db.articles.toArray(),
    db.categories.toArray(),
    db.essayKnowledge.toArray(),
  ]);
  return JSON.stringify({
    version: 1 as const,
    exportedAt: new Date().toISOString(),
    articles,
    categories,
    essayKnowledge,
  });
}

/** exportJSONのessayKnowledge部の検証（旧バックアップ互換のため全体は任意）。 */
const EssayKnowledgePayloadSchema = z.object({
  id: z.string().min(1),
  articleId: z.string().min(1),
  themes: z.array(z.string()).optional().default([]),
  problems: z.array(z.string()).optional().default([]),
  causes: z.array(z.string()).optional().default([]),
  fields: z.array(z.string()).optional().default([]),
  examples: z.array(z.object({ text: z.string(), provenance: z.string() })).optional().default([]),
  solutions: z.array(z.object({ text: z.string(), merits: z.string(), demerits: z.string() })).optional().default([]),
  transferable: z.array(z.string()).optional().default([]),
  factVsInference: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
});

/** Zod検証後に取り込む。不正なら投げる（部分書き込みしない）。 */
export async function importJSON(json: unknown): Promise<{
  articles: number;
  categories: number;
  essayKnowledge: number;
}> {
  const raw = typeof json === "string" ? JSON.parse(json) : json;
  const parsed = ExportSchema.parse(raw);
  const knowledgeRaw = (raw as Record<string, unknown> | null)?.essayKnowledge;
  const knowledge = knowledgeRaw === undefined ? [] : z.array(EssayKnowledgePayloadSchema).parse(knowledgeRaw);
  await db.transaction(
    "rw",
    [db.articles, db.categories, db.essayKnowledge],
    async () => {
      await db.articles.bulkPut(parsed.articles);
      await db.categories.bulkPut(parsed.categories);
      if (knowledge.length > 0) await db.essayKnowledge.bulkPut(knowledge);
    },
  );
  return { articles: parsed.articles.length, categories: parsed.categories.length, essayKnowledge: knowledge.length };
}

/** 全ストアを空にする（設定画面の全削除用）。 */
export async function clearAllData(): Promise<void> {
  await db.transaction(
    "rw",
    [db.articles, db.terms, db.nodes, db.edges, db.quizzes, db.attempts, db.learnEvents, db.essayKnowledge, db.settings, db.categories],
    async () => {
      await Promise.all(db.tables.map((t) => t.clear()));
    },
  );
}
