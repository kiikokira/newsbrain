/**
 * 設定Repository。Task 2のollama設定（キー "ollama"）と共存し、
 * 他設定は分離キーで保存する。Dexie不可時はlocalStorageに写す。
 */
import { db } from "../db";
import { OllamaSettingsSchema, type OllamaSettings } from "../validate";
import { getEnv } from "../env";

export type { OllamaSettings };

export const OLLAMA_KEY = "ollama";
const LS_PREFIX = "newsbrain.settings.";

function readLocal<T>(key: string): T | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: unknown): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
  } catch {
    // 保存できなくても画面側で扱う
  }
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  try {
    const value = await db.settings.get(key);
    if (value !== undefined) return value as T;
  } catch {
    // IndexedDB不可時はフォールバックへ
  }
  return readLocal<T>(key) ?? fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  try {
    await db.settings.put(value, key);
  } catch {
    // IndexedDB不可でもlocalStorageには残す
  }
  writeLocal(key, value);
}

export async function getOllamaSettings(): Promise<OllamaSettings> {
  const env = getEnv();
  const fallback: OllamaSettings = {
    baseUrl: env.ollamaBaseUrl,
    model: env.ollamaModel,
    contextLen: env.contextLen,
  };
  const raw = await getSetting<unknown>(OLLAMA_KEY, fallback);
  const parsed = OllamaSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}

export async function saveOllamaSettings(value: OllamaSettings): Promise<void> {
  const valid = OllamaSettingsSchema.parse(value);
  await setSetting(OLLAMA_KEY, valid);
}

export async function listCategories(): Promise<string[]> {
  try {
    const rows = await db.categories.toArray();
    const names = rows.map((r) => r.name).filter((n) => typeof n === "string" && n.trim() !== "");
    if (names.length > 0) return [...new Set(names)];
  } catch {
    // IndexedDB不可時は既定のみ
  }
  const { DEFAULT_CATEGORIES } = await import("../db");
  return [...DEFAULT_CATEGORIES];
}

export async function addCategory(name: string): Promise<string[]> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("カテゴリ名を入力してください");
  try {
    await db.categories.put({ name: trimmed });
  } catch {
    throw new Error("カテゴリを保存できませんでした");
  }
  return listCategories();
}
