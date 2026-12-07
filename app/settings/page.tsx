"use client";

import { useEffect, useState } from "react";
import OllamaBadge, { getOllamaMessage } from "../../components/OllamaBadge";
import { useOllamaStatus } from "../../hooks/useOllamaStatus";
import { getEnv } from "../../lib/env";
import {
  classifyStatus,
  type OllamaStatusState,
} from "../../lib/ollama";

interface SavedSettings {
  baseUrl: string;
  model: string;
  contextLen: number;
}

const DB_NAME = "newsbrain";
const STORE_NAME = "settings";
const SETTINGS_KEY = "ollama";
const LS_KEY = "newsbrain.settings";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("確認できない"));
  });
}

async function loadSettings(): Promise<SavedSettings | null> {
  try {
    const db = await openDb();
    try {
      const value = await new Promise<SavedSettings | null>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readonly");
          const req = tx.objectStore(STORE_NAME).get(SETTINGS_KEY);
          req.onsuccess = () =>
            resolve((req.result as SavedSettings | undefined) ?? null);
          req.onerror = () => reject(req.error ?? new Error("確認できない"));
        },
      );
      if (value) return value;
    } finally {
      db.close();
    }
  } catch {
    // IndexedDB不可時は localStorage にフォールバック
  }
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as SavedSettings;
  } catch {
    // 読み出せなければ既定値を使う
  }
  return null;
}

async function storeSettings(value: SavedSettings): Promise<void> {
  try {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(value, SETTINGS_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("確認できない"));
      });
    } finally {
      db.close();
    }
  } catch {
    // IndexedDB不可でも localStorage には残す
  }
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(value));
  } catch {
    // 保存できなくても画面には成功・失敗を表示側で扱う
  }
}

export default function SettingsPage() {
  const env = getEnv();
  const headerStatus = useOllamaStatus();

  const [baseUrl, setBaseUrl] = useState(env.ollamaBaseUrl);
  const [model, setModel] = useState(env.ollamaModel);
  const [contextLen, setContextLen] = useState(env.contextLen);
  const [models, setModels] = useState<string[]>([]);
  const [testState, setTestState] =
    useState<OllamaStatusState | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadSettings().then((saved) => {
      if (cancelled || !saved) return;
      if (saved.baseUrl) setBaseUrl(saved.baseUrl);
      if (saved.model) setModel(saved.model);
      if (typeof saved.contextLen === "number" && saved.contextLen > 0) {
        setContextLen(saved.contextLen);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function fetchModels(base: string): Promise<string[]> {
    const res = await fetch(
      `/api/ollama/models?baseUrl=${encodeURIComponent(base)}`,
      { cache: "no-store" },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { models?: unknown };
    return Array.isArray(data.models)
      ? (data.models as unknown[]).filter(
          (m): m is string => typeof m === "string",
        )
      : [];
  }

  async function handleTest() {
    setTesting(true);
    setNotice(null);
    try {
      const [statusRes, modelList] = await Promise.all([
        fetch(
          `/api/ollama/status?baseUrl=${encodeURIComponent(baseUrl)}`,
          { cache: "no-store" },
        ),
        fetchModels(baseUrl),
      ]);
      setModels(modelList);
      if (!statusRes.ok) {
        setTestState("error");
        return;
      }
      const data = (await statusRes.json()) as {
        state?: OllamaStatusState;
        models?: string[];
      };
      const list = Array.isArray(data.models) ? data.models : modelList;
      if (
        data.state === "connected" ||
        data.state === "down" ||
        data.state === "no-model"
      ) {
        setTestState(data.state);
      } else {
        setTestState(
          classifyStatus({ ok: true, models: list }, false),
        );
      }
      if (modelList.length > 0 && !modelList.includes(model)) {
        setModel(modelList[0]);
      }
    } catch {
      setTestState("error");
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    const parsed = Number(contextLen);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setNotice("context長には1以上の数値を入力してください。");
      setSaving(false);
      return;
    }
    await storeSettings({
      baseUrl: baseUrl.trim() || env.ollamaBaseUrl,
      model: model.trim() || env.ollamaModel,
      contextLen: Math.floor(parsed),
    });
    setSaving(false);
    setNotice("設定を保存しました。");
  }

  const testMessage = testState ? getOllamaMessage(testState) : null;

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">設定</h1>
      <OllamaBadge state={headerStatus.state} />

      <form onSubmit={handleSave} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">接続先URL（OLLAMA_BASE_URL）</span>
          <input
            name="ollamaBaseUrl"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
          />
        </label>

        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">モデル名（OLLAMA_MODEL）</span>
          <div className="flex gap-2">
            <input
              name="ollamaModel"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="button"
              onClick={() => {
                setTesting(true);
                void fetchModels(baseUrl)
                  .then((list) => {
                    setModels(list);
                    if (list.length > 0) setModel(list[0]);
                  })
                  .catch(() => setModels([]))
                  .finally(() => setTesting(false));
              }}
              className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700"
            >
              一覧更新
            </button>
          </div>
          {models.length > 0 ? (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                導入済みモデルから選択
              </span>
              <select
                value={models.includes(model) ? model : ""}
                onChange={(e) => {
                  if (e.target.value) setModel(e.target.value);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
              >
                {!models.includes(model) && (
                  <option value="">選択してください</option>
                )}
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              モデル一覧が空です。導入案内: `ollama pull {env.ollamaModel}`
              を実行してモデルをインストールしてください。
            </p>
          )}
        </div>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">context長</span>
          <input
            name="contextLen"
            type="number"
            min={1}
            value={contextLen}
            onChange={(e) => setContextLen(Number(e.target.value))}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
          />
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={testing}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
          >
            {testing ? "確認中…" : "接続テスト"}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50 dark:border-slate-700"
          >
            {saving ? "保存中…" : "保存"}
          </button>
        </div>

        {testing && (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            処理中…
          </p>
        )}
        {testState && (
          <div className="flex flex-col gap-1">
            <OllamaBadge state={testState} />
            {testMessage ? null : testState === "error" ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                確認できない
              </p>
            ) : null}
          </div>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        <p className="text-xs text-slate-500 dark:text-slate-400">
          現在の既定値: {env.ollamaBaseUrl} / {env.ollamaModel}
        </p>
      </form>
    </section>
  );
}
