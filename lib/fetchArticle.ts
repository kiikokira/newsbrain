/**
 * サーバー専用モジュール: 記事HTMLの取得・抽出。全文は保持せず、
 * 抜粋（500字×最大3件）と要約向けメタ情報のみ返す。
 * クライアントからは `/api/article/fetch` 経由でのみ利用すること。
 */

import * as cheerio from "cheerio";
import { resolveAndValidate, SsrfError } from "./ssrf";
import type { DnsLookupFn } from "./ssrf";

export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
export const EXCERPT_CHARS = 500;
export const EXCERPT_COUNT = 3;

export type ArticleCode =
  | "INVALID_URL"
  | "SSRF_BLOCKED"
  | "DNS_FAILED"
  | "TIMEOUT"
  | "TOO_LARGE"
  | "UNSUPPORTED_CONTENT"
  | "FETCH_FAILED"
  | "PARSE_FAILED";

export class ArticleError extends Error {
  readonly code: ArticleCode;
  readonly status: number;
  constructor(code: ArticleCode, status: number, message: string) {
    super(message);
    this.name = "ArticleError";
    this.code = code;
    this.status = status;
  }
}

export interface FetchedArticle {
  title: string;
  site: string;
  publishedAt: string | null;
  excerpt: string[];
  chars: number;
}

export function statusForCode(code: ArticleCode): number {
  switch (code) {
    case "INVALID_URL":
      return 400;
    case "SSRF_BLOCKED":
      return 403;
    case "TIMEOUT":
      return 504;
    case "TOO_LARGE":
      return 413;
    case "UNSUPPORTED_CONTENT":
      return 415;
    case "PARSE_FAILED":
      return 422;
    default:
      return 502;
  }
}

function toArticleError(e: unknown): ArticleError {
  if (e instanceof ArticleError) return e;
  if (e instanceof SsrfError) {
    const status =
      e.code === "INVALID_URL" ? 400 : e.code === "SSRF_BLOCKED" ? 403 : 502;
    return new ArticleError(e.code, status, e.message);
  }
  return new ArticleError("FETCH_FAILED", 502, "記事の取得に失敗しました");
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function isHtmlContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const ct = contentType.toLowerCase();
  return ct.includes("text/html") || ct.includes("application/xhtml+xml");
}

async function readBodyWithLimit(res: Response): Promise<string> {
  const lengthHeader = res.headers.get("content-length");
  if (lengthHeader !== null && Number(lengthHeader) > MAX_BYTES) {
    throw new ArticleError("TOO_LARGE", 413, "記事が大きすぎます（上限2MB）");
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const text = await res.text();
    if (text.length * 3 > MAX_BYTES) {
      throw new ArticleError("TOO_LARGE", 413, "記事が大きすぎます（上限2MB）");
    }
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new ArticleError("TOO_LARGE", 413, "記事が大きすぎます（上限2MB）");
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

async function fetchOnce(
  url: string,
  fetchFn: typeof fetch,
  lookupFn?: DnsLookupFn,
): Promise<{ res: Response; url: string }> {
  // 毎回DNS解決し直し、私的IP・メタデータIPを拒否する
  await resolveAndValidate(url, lookupFn);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchFn(url, {
      signal: controller.signal,
      redirect: "manual",
      headers: { "user-agent": "newsbrain/1.0 (+article-fetch)" },
    });
    return { res, url };
  } catch (e) {
    if (controller.signal.aborted) {
      throw new ArticleError("TIMEOUT", 504, "取得がタイムアウトしました（10秒）");
    }
    throw new ArticleError("FETCH_FAILED", 502, "記事の取得に失敗しました");
  } finally {
    clearTimeout(timer);
  }
}

export function extractArticle(html: string, baseUrl: string): FetchedArticle {
  const $ = cheerio.load(html);
  $("script, style, noscript, nav, header, footer, aside, form").remove();

  const meta = (name: string): string | null => {
    const el = $(`meta[property="${name}"], meta[name="${name}"]`).first();
    const content = el.attr("content");
    return typeof content === "string" && content.trim() !== "" ? content.trim() : null;
  };

  const title =
    meta("og:title") ??
    $("title").first().text().trim() ??
    "";
  let hostname = "";
  try {
    hostname = new URL(baseUrl).hostname;
  } catch {
    hostname = "";
  }
  const site = meta("og:site_name") ?? hostname;
  const publishedAt =
    meta("article:published_time") ??
    meta("date") ??
    $("time[datetime]").first().attr("datetime") ??
    null;

  const bodyText =
    $("article").text() || $("main").text() || $("body").text() || "";
  const normalized = bodyText.replace(/\s+/g, " ").trim();

  if (normalized === "") {
    throw new ArticleError("PARSE_FAILED", 422, "本文を抽出できませんでした。本文貼付で取り込んでください");
  }

  const excerpt: string[] = [];
  for (let i = 0; i < EXCERPT_COUNT; i++) {
    const part = normalized.slice(i * EXCERPT_CHARS, (i + 1) * EXCERPT_CHARS);
    if (part === "") break;
    excerpt.push(part);
  }

  return { title, site, publishedAt, excerpt, chars: normalized.length };
}

export interface FetchArticleOptions {
  /** DNS解決の差し替え（テスト用。既定はnode:dns）。 */
  lookup?: DnsLookupFn;
}

/**
 * 記事URLを取得し、タイトル・サイト・公開日・抜粋（500字×最大3件）を返す。
 * 全文は保持しない。失敗時はcode付きArticleErrorを投げる。
 */
export async function fetchArticle(
  url: string,
  fetchFn: typeof fetch = fetch,
  options: FetchArticleOptions = {},
): Promise<FetchedArticle> {
  let current = url;
  try {
    new URL(current);
  } catch {
    throw new ArticleError("INVALID_URL", 400, "URLが不正です");
  }

  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    let res: Response;
    try {
      ({ res } = await fetchOnce(current, fetchFn, options.lookup));
    } catch (e) {
      throw toArticleError(e);
    }

    if (isRedirect(res.status)) {
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!location) {
        throw new ArticleError("FETCH_FAILED", 502, "記事の取得に失敗しました");
      }
      try {
        current = new URL(location, current).toString();
      } catch {
        throw new ArticleError("INVALID_URL", 400, "リダイレクト先URLが不正です");
      }
      if (i === MAX_REDIRECTS) {
        throw new ArticleError("FETCH_FAILED", 502, "リダイレクトが多すぎます");
      }
      continue;
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new ArticleError("FETCH_FAILED", 502, "記事の取得に失敗しました");
    }
    if (!isHtmlContentType(res.headers.get("content-type"))) {
      await res.body?.cancel().catch(() => undefined);
      throw new ArticleError("UNSUPPORTED_CONTENT", 415, "HTML以外のコンテンツは取得できません");
    }
    const html = await readBodyWithLimit(res);
    return extractArticle(html, current);
  }

  throw new ArticleError("FETCH_FAILED", 502, "記事の取得に失敗しました");
}
