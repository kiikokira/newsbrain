/**
 * Workers AI モデル台帳（クライアント安全: 型と定数のみ）。
 * Freeで動作確認できたものだけを allowlist に載せる。
 * 有料モデルへの自動切替は禁止のため、unknownなモデルは実行拒否する。
 */

export const AI_MODEL_IDS = [
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/openai/gpt-oss-120b",
  "@cf/zai-org/glm-4.7-flash",
] as const;

export type AiModelId = (typeof AI_MODEL_IDS)[number];

export interface AiModelMeta {
  id: AiModelId;
  label: string;
  /** 既定にするか。Free確実なものだけtrue。 */
  isDefault: boolean;
  /** Free動作が実アカウントで未確認ならtrue（選択は可・自動昇格は不可）。 */
  needsVerification: boolean;
  /** 廃止済みならtrue（選択肢に出さない）。 */
  deprecated: boolean;
  /** 推定Neurons/1Kトークン（実測usageが取れない時の推定用。公式値で更新する）。 */
  estimatedNeuronsPer1kTokens: number;
  strengths: string[];
}

export const AI_MODELS: readonly AiModelMeta[] = [
  {
    id: "@cf/google/gemma-4-26b-a4b-it",
    label: "Gemma 4 26B（既定・Free）",
    isDefault: true,
    needsVerification: false,
    deprecated: false,
    estimatedNeuronsPer1kTokens: 1.2,
    strengths: ["日本語", "長文読解", "JSON安定性"],
  },
  {
    id: "@cf/openai/gpt-oss-120b",
    label: "GPT-OSS 120B（高推論・Free確認済み）",
    isDefault: false,
    needsVerification: false,
    deprecated: false,
    estimatedNeuronsPer1kTokens: 4.5,
    strengths: ["論理推論", "背景説明", "記述評価"],
  },
  {
    id: "@cf/zai-org/glm-4.7-flash",
    label: "GLM-4.7 Flash（高速・Free確認済み）",
    isDefault: false,
    needsVerification: false,
    deprecated: false,
    estimatedNeuronsPer1kTokens: 0.8,
    strengths: ["速度", "多言語", "節約"],
  },
] as const;

export const DEFAULT_AI_MODEL: AiModelId = "@cf/google/gemma-4-26b-a4b-it";

/** allowlist外・廃止モデルは受け付けない。 */
export function isAllowedModel(value: unknown): value is AiModelId {
  if (typeof value !== "string") return false;
  const hit = AI_MODELS.find((m) => m.id === value);
  return hit !== undefined && !hit.deprecated;
}

export function getModelMeta(id: AiModelId): AiModelMeta {
  const hit = AI_MODELS.find((m) => m.id === id);
  if (!hit) throw new Error("許可されていないモデルです");
  return hit;
}

/** 有料が疑われるモデルID（現行料金表で支払い方法が必要なもの）はここで遮断する。 */
const BLOCKED_SUBSTRINGS = ["glm-5", "deepseek-v4", "kimi-k2.6", "gpt-5", "claude-4"];

export function isBlockedPaidModel(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const v = value.toLowerCase();
  return BLOCKED_SUBSTRINGS.some((s) => v.includes(s));
}
