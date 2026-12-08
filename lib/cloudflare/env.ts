/**
 * サーバー専用: Cloudflare bindings (DB/AI) の取得。
 * - ローカル開発・テスト: globalThis 経由（互換維持）
 * - デプロイWorker: getCloudflareContext().env 経由
 * どちらにも無ければ null。
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";

export function getBinding<T>(name: "DB" | "AI"): T | null {
  try {
    const g = globalThis as unknown as Record<string, unknown>;
    if (g[name] !== undefined && g[name] !== null) return g[name] as T;
  } catch {
    // 無視
  }
  try {
    const ctx = getCloudflareContext() as unknown as {
      env?: Record<string, unknown>;
    };
    const env = ctx?.env;
    if (env && env[name] !== undefined && env[name] !== null) return env[name] as T;
  } catch {
    // ワーカー外・静的生成中などは取れない
  }
  return null;
}
