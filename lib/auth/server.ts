/**
 * サーバー専用: 最小認証（単独利用＋将来の複数人対応）。
 * - D1 bindingが無い環境（ローカル開発・テスト）は認証を要求しない（"local"）。
 * - D1がありusersが0件なら未初期化（setupが必要）。
 * - パスワードはPBKDF2-SHA256でハッシュし、平文・可逆保存はしない。
 * - セッションはhttpOnly cookie（nb_session）で30日。
 */

export const SESSION_COOKIE = "nb_session";
const SESSION_DAYS = 30;

import { getBinding } from "../cloudflare/env";

interface D1Stmt {
  bind: (...args: unknown[]) => { run: () => Promise<unknown>; first: <T = Record<string, unknown>>() => Promise<T | null>; all: <T = Record<string, unknown>>() => Promise<{ results: T[] }> };
}
interface D1Like {
  prepare: (sql: string) => D1Stmt;
}

function getD1(): D1Like | null {
  return getBinding<D1Like>("DB");
}

export function hasD1(): boolean {
  return getD1() !== null;
}

function bytesToHex(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function randomHex(n: number): string {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return bytesToHex(b);
}

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const pwBytes = enc.encode(password);
  const saltBytes = hexToBytes(saltHex);
  const key = await crypto.subtle.importKey("raw", pwBytes.buffer as ArrayBuffer, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBytes.buffer as ArrayBuffer, iterations: 100_000 },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function userCount(): Promise<number> {
  const d1 = getD1();
  if (!d1) return 0;
  try {
    const row = await d1.prepare("SELECT COUNT(*) as c FROM users").bind().first<{ c: number }>();
    return Number(row?.c ?? 0);
  } catch {
    return 0;
  }
}

export async function createFirstUser(password: string): Promise<{ id: string }> {
  const d1 = getD1();
  if (!d1) throw new Error("D1 bindingがありません");
  if (password.length < 8) throw new Error("パスワードは8文字以上にしてください");
  const n = await userCount();
  if (n > 0) throw new Error("既にユーザーが登録されています");
  const id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : randomHex(16);
  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  await d1.prepare("INSERT INTO users (id, created_at, pass_salt, pass_hash) VALUES (?, ?, ?, ?)").bind(id, new Date().toISOString(), salt, hash).run();
  return { id };
}

export async function verifyLogin(password: string): Promise<{ id: string } | null> {
  const d1 = getD1();
  if (!d1) return null;
  const row = await d1.prepare("SELECT id, pass_salt, pass_hash FROM users LIMIT 1").bind().first<{ id: string; pass_salt: string; pass_hash: string }>();
  if (!row) return null;
  const hash = await hashPassword(password, row.pass_salt);
  if (hash !== row.pass_hash) return null;
  return { id: row.id };
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: string }> {
  const d1 = getD1();
  if (!d1) throw new Error("D1 bindingがありません");
  const token = randomHex(32);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString();
  await d1.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(token, userId, now.toISOString(), expiresAt).run();
  return { token, expiresAt };
}

export async function destroySession(token: string): Promise<void> {
  const d1 = getD1();
  if (!d1) return;
  try {
    await d1.prepare("DELETE FROM sessions WHERE id = ?").bind(token).run();
  } catch {
    // 無視
  }
}

export function getSessionToken(request: Request): string | null {
  const cookie = request.headers.get("cookie") ?? "";
  const parts = cookie.split(";").map((p) => p.trim());
  for (const p of parts) {
    if (p.startsWith(SESSION_COOKIE + "=")) {
      const v = p.slice(SESSION_COOKIE.length + 1);
      if (/^[0-9a-f]{8,128}$/i.test(v)) return v;
    }
  }
  return null;
}

export function sessionCookieHeader(token: string, expiresAt: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${secure}; Expires=${new Date(expiresAt).toUTCString()}`;
}

export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/**
 * 認証が必要なAPI用のユーザー解決。
 * - D1無し → "local"（ローカル開発・テストの互換維持）
 * - D1有り・users 0件 → null（setup待ち）
 * - D1有り・セッション有効 → userId
 * - それ以外 → null
 */
export async function requireUserId(request: Request): Promise<string | null> {
  const d1 = getD1();
  if (!d1) return "local";
  const n = await userCount();
  if (n === 0) return null;
  const token = getSessionToken(request);
  if (!token) return null;
  try {
    const row = await d1.prepare("SELECT user_id, expires_at FROM sessions WHERE id = ?").bind(token).first<{ user_id: string; expires_at: string }>();
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await destroySession(token);
      return null;
    }
    return row.user_id;
  } catch {
    return null;
  }
}
