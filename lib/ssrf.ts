/**
 * サーバー専用モジュール: Nodeのdns/netを使い、記事URLのSSRF検査を行う。
 * クライアントコンポーネント（"use client"）やブラウザで動くコードからは
 * 絶対にimportしないこと。ブラウザは `/api/article/fetch`（Next.jsサーバー）
 * 経由でのみ記事取得に触れる。
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export type SsrfCode = "INVALID_URL" | "SSRF_BLOCKED" | "DNS_FAILED";

export class SsrfError extends Error {
  readonly code: SsrfCode;
  constructor(code: SsrfCode, message: string) {
    super(message);
    this.name = "SsrfError";
    this.code = code;
  }
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const v = Number(p);
    if (v < 0 || v > 255) return null;
    n = n * 256 + v;
  }
  return n >>> 0;
}

function inRange(ip: string, cidr: string, bits: number): boolean {
  const a = ipv4ToInt(ip);
  const b = ipv4ToInt(cidr);
  if (a === null || b === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

/** プライベート/特殊用途IPならtrue。IPv4・IPv6両対応。 */
export function isPrivateIp(ip: string): boolean {
  let v = ip.trim().toLowerCase();
  if (v.startsWith("[") && v.endsWith("]")) v = v.slice(1, -1);

  // IPv6
  if (v.includes(":")) {
    if (v === "::1" || v === "::") return true;
    // IPv4射影アドレス ::ffff:a.b.c.d は内側のIPv4で判定
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    // リンクローカル fe80::/10（先頭10ビットが 1111111010）
    const first = v.split(":")[0] ?? "";
    const n = Number.parseInt(first, 16);
    if (!Number.isNaN(n) && (n & 0xffc0) === 0xfe80) return true;
    if (v.startsWith("fc") || v.startsWith("fd")) return true; // ユニークローカル fc00::/7
    if (v.startsWith("ff")) return true; // マルチキャスト ff00::/8
    return false;
  }

  // IPv4
  if (ipv4ToInt(v) === null) return false;
  return (
    inRange(v, "0.0.0.0", 8) || // 自ホスト
    inRange(v, "10.0.0.0", 8) || // プライベート
    inRange(v, "100.64.0.0", 10) || // CGNAT共有アドレス
    inRange(v, "127.0.0.0", 8) || // ループバック
    inRange(v, "169.254.0.0", 16) || // リンクローカル（169.254.169.254等メタデータ含む）
    inRange(v, "172.16.0.0", 12) || // プライベート
    inRange(v, "192.0.2.0", 24) || // TEST-NET-1
    inRange(v, "192.168.0.0", 16) || // プライベート
    inRange(v, "198.18.0.0", 15) || // ベンチマーク
    inRange(v, "198.51.100.0", 24) || // TEST-NET-2
    inRange(v, "203.0.113.0", 24) || // TEST-NET-3
    inRange(v, "224.0.0.0", 4) || // マルチキャスト
    inRange(v, "240.0.0.0", 4) // 予約・ブロードキャスト
  );
}

function stripBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

/** 数値パートを10進/16進(0x)/8進(先行0)として読む。不正ならnull。 */
function parseNumericPart(part: string): number | null {
  if (/^0[xX][0-9a-fA-F]+$/.test(part)) {
    const v = Number.parseInt(part.slice(2), 16);
    return Number.isSafeInteger(v) ? v : null;
  }
  if (/^0[0-7]*$/.test(part) && part.length > 1) {
    // 先行0は8進（inet_aton準拠）。8/9を含む場合は10進としても読めないため不正扱い。
    const v = Number.parseInt(part, 8);
    return Number.isSafeInteger(v) ? v : null;
  }
  if (/^[0-9]+$/.test(part)) {
    // 先行0＋8/9混じり（例: "09"）はホスト名扱いにせず弾くためnull。
    if (part.length > 1 && part.startsWith("0")) return null;
    const v = Number.parseInt(part, 10);
    return Number.isSafeInteger(v) ? v : null;
  }
  return null;
}

/**
 * inet_aton風の数値IPv4リテラル（1〜4パート、10進/16進/8進混在可）を
 * 正規のドット10進4オクテットに直す。該当しなければnull。
 * 例: "2130706433"→"127.0.0.1"、"0x7f.0.0.1"→"127.0.0.1"、
 * "0177.0.0.1"→"127.0.0.1"。
 */
export function parseNumericIPv4(host: string): string | null {
  const h = host.trim().replace(/\.+$/, "");
  if (h === "" || /[^0-9a-fA-FxX.]/.test(h)) return null;
  const parts = h.split(".");
  if (parts.length < 1 || parts.length > 4 || parts.some((p) => p === "")) {
    return null;
  }
  const nums: number[] = [];
  for (const p of parts) {
    const v = parseNumericPart(p);
    if (v === null || v < 0) return null;
    nums.push(v);
  }
  let n: number;
  if (nums.length === 1) {
    if (nums[0] > 0xffffffff) return null;
    n = nums[0];
  } else if (nums.length === 2) {
    if (nums[0] > 0xff || nums[1] > 0xffffff) return null;
    n = nums[0] * 0x1000000 + nums[1];
  } else if (nums.length === 3) {
    if (nums[0] > 0xff || nums[1] > 0xff || nums[2] > 0xffff) return null;
    n = nums[0] * 0x1000000 + nums[1] * 0x10000 + nums[2];
  } else {
    if (nums.some((v) => v > 0xff)) return null;
    n = ((nums[0] * 256 + nums[1]) * 256 + nums[2]) * 256 + nums[3];
  }
  return [24, 16, 8, 0].map((s) => String((n >>> s) & 0xff)).join(".");
}

/** 正規IPリテラル（node:net.isIP）または数値IPv4リテラルなら正規形を返す。 */
function canonicalIpLiteral(host: string): string | null {
  const h = stripBrackets(host);
  if (isIP(h) !== 0) return h;
  return parseNumericIPv4(h);
}

/**
 * 同期の簡易検査（DNS解決なし）。http/httpsのみ許可し、
 * localhost・IPリテラルの私的アドレス等を拒否する。
 */
export function isAllowedUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "" || host === "localhost" || host.endsWith(".localhost")) {
    return false;
  }
  const literal = canonicalIpLiteral(host);
  if (literal !== null && isPrivateIp(literal)) return false;
  return true;
}

export interface ValidatedUrl {
  hostname: string;
  ips: string[];
}

export type DnsLookupFn = (hostname: string) => Promise<string[]>;

async function defaultLookup(hostname: string): Promise<string[]> {
  let records: { address: string }[];
  try {
    records = await dnsLookup(stripBrackets(hostname), { all: true });
  } catch {
    throw new SsrfError("DNS_FAILED", "ホスト名を解決できませんでした");
  }
  return records.map((r) => r.address);
}

/**
 * URLを検証し、DNS解決後の全IPが公開アドレスであることを確認する。
 * 解決失敗・私的IP・メタデータIPはSsrfErrorで拒否する。
 * リダイレクト先URLにも毎回適用すること。
 */
export async function resolveAndValidate(
  url: string,
  lookupFn: DnsLookupFn = defaultLookup,
): Promise<ValidatedUrl> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SsrfError("INVALID_URL", "URLが不正です");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfError("INVALID_URL", "http/httpsのみ許可されています");
  }
  if (!isAllowedUrl(url)) {
    throw new SsrfError("SSRF_BLOCKED", "このURLへの取得は許可されていません");
  }
  const hostname = parsed.hostname;
  let ips: string[];
  try {
    ips = await lookupFn(stripBrackets(hostname));
  } catch (e) {
    if (e instanceof SsrfError) throw e;
    throw new SsrfError("DNS_FAILED", "ホスト名を解決できませんでした");
  }
  if (ips.length === 0) {
    throw new SsrfError("DNS_FAILED", "ホスト名を解決できませんでした");
  }
  for (const ip of ips) {
    if (isPrivateIp(ip)) {
      throw new SsrfError(
        "SSRF_BLOCKED",
        "このURLへの取得は許可されていません",
      );
    }
  }
  return { hostname, ips };
}
