/**
 * サーバー専用: 共有問題バンク（D1 `quiz_bank` ＋プロセス内メモリ）。
 * クライアントコンポーネント（"use client"）からはimportしないこと。
 * D1が使えない環境・失敗時はメモリ（24時間TTL）へフォールバックする。
 */
import { getBinding } from "./cloudflare/env";

interface D1Stmt {
  bind: (...args: unknown[]) => {
    run: () => Promise<unknown>;
    first?: <T = Record<string, unknown>>() => Promise<T | null>;
    all?: <T = Record<string, unknown>>() => Promise<{ results: T[] } | T[]>;
  };
}

interface D1Like {
  prepare: (sql: string) => D1Stmt;
}

const BANK_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PAYLOAD_CHARS = 100_000;

interface MemoryEntry {
  value: unknown;
  expiresAt: number;
}

const memory = new Map<string, MemoryEntry>();

function getD1(): D1Like | null {
  return getBinding<D1Like>("DB");
}

function parseStoredPayload(
  value: unknown,
): { ok: true; value: unknown } | { ok: false } {
  if (typeof value !== "string") return { ok: false };
  try {
    return { ok: true, value: JSON.parse(value) as unknown };
  } catch {
    return { ok: false };
  }
}

/** 共有バンクからpayloadを取得する。無ければnull。 */
export async function getQuizBank(key: string): Promise<unknown | null> {
  const d1 = getD1();
  if (d1) {
    try {
      const stmt = d1
        .prepare("SELECT payload_json FROM quiz_bank WHERE content_key = ?")
        .bind(key);
      let row: unknown = null;
      const first = stmt.first;
      const all = stmt.all;
      if (typeof first === "function") {
        row = await first<{ payload_json?: unknown }>();
      } else if (typeof all === "function") {
        const res = await all<{ payload_json?: unknown }>();
        const rows = Array.isArray(res) ? res : (res?.results ?? []);
        row = rows[0] ?? null;
      }
      const stored =
        typeof row === "string"
          ? row
          : row && typeof row === "object"
            ? (row as { payload_json?: unknown }).payload_json
            : undefined;
      const parsed = parseStoredPayload(stored);
      if (parsed.ok) return parsed.value;
    } catch {
      // D1失敗時はメモリへフォールバック
    }
  }
  const entry = memory.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memory.delete(key);
    return null;
  }
  return entry.value;
}

/**
 * 共有バンクへpayloadを保存する。
 * JSONで100,000字を超える場合・直列化不能な場合は保存しない。
 */
export async function putQuizBank(entry: {
  key: string;
  promptVersion: string;
  model: string;
  payload: unknown;
}): Promise<void> {
  let json: string;
  try {
    const serialized = JSON.stringify(entry.payload);
    if (typeof serialized !== "string") return;
    json = serialized;
  } catch {
    return;
  }
  if (json.length > MAX_PAYLOAD_CHARS) return;

  const now = Date.now();
  memory.set(entry.key, { value: entry.payload, expiresAt: now + BANK_TTL_MS });

  const d1 = getD1();
  if (!d1) return;
  try {
    await d1
      .prepare(
        "INSERT OR REPLACE INTO quiz_bank (content_key, prompt_version, model, payload_json, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(
        entry.key,
        entry.promptVersion,
        entry.model,
        json,
        new Date(now).toISOString(),
      )
      .run();
  } catch {
    // メモリへ保存済みのため生成自体は継続する
  }
}

/** テスト用にメモリキャッシュを全件破棄する。 */
export function clearQuizBankMemoryForTests(): void {
  memory.clear();
}
