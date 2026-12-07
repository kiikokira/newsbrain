/**
 * サーバー専用モジュール: Ollamaへの直接fetchを含む。
 * クライアントコンポーネント（"use client"）やブラウザで動く
 * コードからは絶対にimportしないこと。ブラウザは `/api/ollama/*`
 *（Next.jsサーバー）経由でのみOllamaに触れる。
 */
import { getEnv } from "./env";
import type { OllamaCheckResult } from "./ollama";

/** 呼出毎の上書きが無ければ env の既定値を返す。 */
export function resolveBaseUrl(override?: string): string {
  const raw = (override ?? "").trim() || getEnv().ollamaBaseUrl;
  return raw.replace(/\/+$/, "");
}

/** SSRF防止: Ollama宛は localhost のみ許可する。 */
export function assertLocalOllamaUrl(baseUrl: string): void {
  const url = new URL(baseUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("OllamaのURLが不正です");
  }
  const host = url.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new Error("Ollamaへの接続はlocalhostのみ許可されています");
  }
}

function extractModelNames(data: unknown): string[] {
  if (typeof data !== "object" || data === null) return [];
  const models = (data as { models?: unknown }).models;
  if (!Array.isArray(models)) return [];
  const names: string[] = [];
  for (const m of models) {
    if (typeof m === "object" && m !== null) {
      const name = (m as { name?: unknown }).name;
      if (typeof name === "string" && name.length > 0) names.push(name);
    }
  }
  return names;
}

async function fetchTags(
  base: string,
  timeoutMs: number,
): Promise<{ res: Response } | { res: null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/api/tags`, {
      signal: controller.signal,
      cache: "no-store",
    });
    return { res };
  } catch {
    return { res: null };
  } finally {
    clearTimeout(timer);
  }
}

/** サーバー専用: `/api/tags` で疎通確認する。タイムアウト8秒。 */
export async function checkOllama(baseUrl?: string): Promise<OllamaCheckResult> {
  const base = resolveBaseUrl(baseUrl);
  assertLocalOllamaUrl(base);
  const { res } = await fetchTags(base, 8000);
  if (res === null || !res.ok) return { ok: false, models: [] };
  const data: unknown = await res.json().catch(() => null);
  return { ok: true, models: extractModelNames(data) };
}

/** サーバー専用: モデル名一覧を返す。疎通不可時は空配列。 */
export async function listModels(baseUrl?: string): Promise<string[]> {
  const result = await checkOllama(baseUrl);
  return result.ok ? result.models : [];
}
