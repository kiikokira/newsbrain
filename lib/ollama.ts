/**
 * クライアント安全モジュール: 型・状態分類・表示文言のみ。
 * 直接のOllama通信（fetch）は含まない。ブラウザからOllamaを呼ぶ場合は
 * 必ずNext.jsサーバー（`/api/ollama/*`）経由にし、直接fetchする処理は
 * サーバー専用モジュールに置くこと。
 */

export type OllamaStatusState =
  | "connected"
  | "checking"
  | "down"
  | "no-model"
  | "busy"
  | "error";

export interface OllamaCheckResult {
  ok: boolean;
  models: string[];
}

const ALL_STATES: readonly OllamaStatusState[] = [
  "connected",
  "checking",
  "down",
  "no-model",
  "busy",
  "error",
];

/** サーバー応答の state 文字列を検証する。不正値は受け付けない。 */
export function isOllamaStatusState(value: unknown): value is OllamaStatusState {
  return (
    typeof value === "string" &&
    (ALL_STATES as readonly string[]).includes(value)
  );
}

/**
 * 6状態すべてをこの関数だけで決める。
 * - busy=true → "busy"（処理中表示）
 * - failed=true → "error"（通信自体が成立しなかった）
 * - resultなし → "checking"（未取得）
 * - resultあり → ok/models で down/no-model/connected
 */
export function classifyStatus(
  result: { ok: boolean; models: string[] } | null | undefined,
  busy: boolean,
  failed = false,
): OllamaStatusState {
  if (busy) return "busy";
  if (failed) return "error";
  if (result === null || result === undefined) return "checking";
  if (!result.ok) return "down";
  if (result.models.length === 0) return "no-model";
  return "connected";
}

export function getOllamaMessage(state: OllamaStatusState): string | null {
  if (state === "down") {
    return "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
  }
  if (state === "no-model") {
    return "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
  }
  return null;
}
