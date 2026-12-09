/**
 * ライブラリ永続化のZod検証（クライアント安全: zodのみ、fetch/envなし）。
 * 全文保存はしない。抜粋は500字×最大3件＋要約のみ。
 */
import { z } from "zod";

const nonEmpty = z.string().trim().min(1);

export const EXCERPT_CHARS = 500;
export const EXCERPT_COUNT = 3;
export const MEMO_MAX = 5000;

export const CategorySchema = z.object({
  name: nonEmpty,
});
export type Category = z.infer<typeof CategorySchema>;

/** 記事レコード。全文カラムを持たない（body/fullText等は受け付けず破棄する）。 */
export const ArticleSchema = z.object({
  id: z.string().min(1),
  title: nonEmpty,
  site: z.string().optional(),
  url: z.string().optional(),
  publishedAt: z.string().nullable().optional(),
  analyzedAt: z.string().optional(),
  savedAt: z.string().min(1),
  updatedAt: z.string().min(1),
  category: z.string().trim().min(1),
  excerpt: z.array(z.string().max(EXCERPT_CHARS)).max(EXCERPT_COUNT).default([]),
  excerptTotalChars: z.number().int().nonnegative().optional(),
  summary: z.string().optional(),
  points: z.array(z.string()).max(5).optional(),
  background: z.string().optional(),
  fav: z.boolean().default(false),
  memo: z.string().max(MEMO_MAX).default(""),
});
export type Article = z.infer<typeof ArticleSchema>;

/** 保存URLをリンクにしてよいか（http/httpsのみ。javascript:等の実行可能スキームを弾く）。 */
export function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

export const EXPORT_VERSION = 1;

/** export/importの外形。記事＋カテゴリのみ（全文は対象外）。 */
export const ExportSchema = z.object({
  version: z.literal(EXPORT_VERSION),
  exportedAt: z.string().min(1),
  articles: z.array(ArticleSchema),
  categories: z.array(CategorySchema),
});
export type ExportData = z.infer<typeof ExportSchema>;

export const OllamaSettingsSchema = z.object({
  baseUrl: nonEmpty,
  model: nonEmpty,
  contextLen: z.number().int().positive(),
});
export type OllamaSettings = z.infer<typeof OllamaSettingsSchema>;
