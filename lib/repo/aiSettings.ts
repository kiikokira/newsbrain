/**
 * AI設定Repository（Workers AIモデル選択＋プロバイダ表示）。
 * Ollama設定（キー "ollama"）とは別キー "ai" で共存し、既存データを消さない。
 */
import { z } from "zod";
import { getSetting, setSetting } from "./settings";
import { DEFAULT_AI_MODEL, isAllowedModel } from "../ai/models";

export const AI_KEY = "ai";

export const AiSettingsSchema = z.object({
  model: z.string().trim().min(1),
});
export type AiSettings = z.infer<typeof AiSettingsSchema>;

export async function getAiSettings(): Promise<AiSettings> {
  const raw = await getSetting<unknown>(AI_KEY, { model: DEFAULT_AI_MODEL });
  const parsed = AiSettingsSchema.safeParse(raw);
  if (!parsed.success) return { model: DEFAULT_AI_MODEL };
  if (!isAllowedModel(parsed.data.model)) return { model: DEFAULT_AI_MODEL };
  return parsed.data;
}

export async function saveAiSettings(value: AiSettings): Promise<void> {
  if (!isAllowedModel(value.model)) {
    throw new Error("許可されていないモデルです");
  }
  await setSetting(AI_KEY, value);
}
