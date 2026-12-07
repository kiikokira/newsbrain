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

export interface ChatOllamaMessage {
  role: string;
  content: string;
}

export interface ChatOllamaArgs {
  baseUrl?: string;
  model: string;
  messages: ChatOllamaMessage[];
  /** `"json"` 指定時は Ollama の `format:"json"` でJSON出力を強制する。 */
  format?: "json";
  options?: Record<string, unknown>;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 思考モデル（qwen3.5等）の長い思考を止める。JSON分析は既定で無効。 */
  think?: boolean;
}

export type OllamaChatErrorCode = "DOWN" | "NO_MODEL";

/** Ollamaチャット失敗を表す。DOWN=停止/不通、NO_MODEL=モデル未導入。 */
export class OllamaChatError extends Error {
  readonly code: OllamaChatErrorCode;
  constructor(code: OllamaChatErrorCode, message: string) {
    super(message);
    this.name = "OllamaChatError";
    this.code = code;
  }
}

/**
 * サーバー専用: Ollama `/api/chat`（stream:false）の共有ヘルパー。
 * `POST /api/ollama/chat` と分析routesは直接fetchせず必ずこれを使う。
 * 成功時は応答JSON全体を返し、失敗時は OllamaChatError を投げる。
 */
export async function chatOllama(args: ChatOllamaArgs): Promise<unknown> {
  const base = resolveBaseUrl(args.baseUrl);
  assertLocalOllamaUrl(base);
  const timeoutMs = args.timeoutMs ?? 120000;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  args.signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: args.model,
        messages: args.messages,
        stream: false,
        think: args.think ?? false,
        ...(args.format ? { format: args.format } : {}),
        ...(args.options ? { options: args.options } : {}),
      }),
      signal: controller.signal,
    });
    if (res.status === 404) {
      throw new OllamaChatError(
        "NO_MODEL",
        "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。",
      );
    }
    if (!res.ok) {
      throw new OllamaChatError(
        "DOWN",
        "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。",
      );
    }
    return (await res.json().catch(() => null)) as unknown;
  } catch (e) {
    if (e instanceof OllamaChatError) throw e;
    throw new OllamaChatError(
      "DOWN",
      "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。",
    );
  } finally {
    clearTimeout(timer);
    args.signal?.removeEventListener("abort", onAbort);
  }
}
