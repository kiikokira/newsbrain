/**
 * サーバー専用: 分析API共通ヘルパー。
 * Ollama現行経路を壊さず、Workers AI allowlistモデルだけクラウドへ。
 * 無料枠ガード＋使用量記録を各ルートで共用する。
 */
import { getEnv } from "../env";
import { chatAI } from "./provider";
import { getBinding } from "../cloudflare/env";
import { DEFAULT_AI_MODEL, isAllowedModel, isBlockedPaidModel } from "./models";
import { getDailyUsage, recordUsage } from "./store";
import { DAILY_FREE_NEURONS, canRunAI } from "./usage";
import type { ChatOllamaMessage } from "../ollama-server";

export const FREE_EXHAUSTED_MESSAGE =
  "本日の無料枠を使い切りました。翌09:00(JST)以降に再試行してください。";
export const CLOUD_DOWN_MESSAGE =
  "クラウドAIに接続できません。デプロイ環境で実行するか、設定でモデルを見直してください。";

export function hasAiBinding(): boolean {
  return getBinding("AI") !== null;
}

/** body.model を解決する。未指定は本番=Workers既定・ローカル=Ollama既定。 */
export function resolveRequestModel(raw: unknown): { model: string; isCloudModel: boolean } {
  const requested = typeof raw === "string" ? raw.trim() : "";
  if (isBlockedPaidModel(requested)) {
    throw new Error("有料モデルはWorkers Freeでは利用できません");
  }
  if (requested !== "") {
    return { model: requested, isCloudModel: isAllowedModel(requested) };
  }
  if (hasAiBinding()) return { model: DEFAULT_AI_MODEL, isCloudModel: true };
  return { model: getEnv().ollamaModel, isCloudModel: false };
}

export async function assertFreeQuota(): Promise<void> {
  const daily = await getDailyUsage();
  if (!canRunAI(daily.totalNeurons, DAILY_FREE_NEURONS)) {
    throw new Error(FREE_EXHAUSTED_MESSAGE);
  }
}

export interface RouteChatOpts {
  model: string;
  contextLen?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  kind: "analyze" | "quiz" | "grade" | "knowledge" | "relations" | "ask" | "coach" | "terms" | "impacts" | "outlook" | "feedback";
}

/**
 * 採点2-call（draft→synth）のcall毎timeout。
 * `withSlot` は2 callsを一括で包み、timeout・修復再試行（各1回）はcall毎に適用する。
 * usage記録は `chatAndRecord` がcall毎に `kind:"grade"` で行う（2 callsで2件）。
 */
export const GRADE_CALL_TIMEOUT_MS = 120_000;

/** chatAIを呼んでテキストを返し、Workers AI時のみ使用量を記録する。 */
export async function chatAndRecord(
  messages: ChatOllamaMessage[],
  opts: RouteChatOpts,
): Promise<string> {
  await assertFreeQuota();
  const r = await chatAI({
    model: opts.model,
    messages,
    json: true,
    maxTokens: opts.maxTokens,
    contextLen: opts.contextLen ?? getEnv().contextLen,
    timeoutMs: opts.timeoutMs ?? 120_000,
    signal: opts.signal,
  });
  const text = r.text;
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error("JSONとして読めませんでした");
  }
  if (r.provider === "workers-ai" && typeof r.model === "string" && isAllowedModel(r.model)) {
    const inputChars = messages.map((m) => m.content.length).reduce((a, b) => a + b, 0);
    try {
      await recordUsage({
        model: r.model,
        inputTokens: Math.ceil(inputChars / 2),
        outputTokens: Math.ceil(text.length / 2),
        neurons: r.usage?.neurons,
        measured: !!r.usage?.measured,
        kind: opts.kind,
      });
    } catch {
      // 記録失敗は無視
    }
  }
  return text;
}

export function isFreeExhaustedMessage(msg: unknown): boolean {
  return msg === FREE_EXHAUSTED_MESSAGE;
}

export function isBindingMissingMessage(msg: unknown): boolean {
  return typeof msg === "string" && msg.includes("Workers AI binding");
}
