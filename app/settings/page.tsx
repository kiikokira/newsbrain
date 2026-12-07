"use client";

import { useEffect, useRef, useState } from "react";
import OllamaBadge from "../../components/OllamaBadge";
import { useOllamaStatus } from "../../hooks/useOllamaStatus";
import { getEnv } from "../../lib/env";
import {
  classifyStatus,
  type OllamaStatusState,
} from "../../lib/ollama";
import {
  getOllamaSettings,
  saveOllamaSettings,
} from "../../lib/repo/settings";
import { clearAllData, exportJSON, importJSON } from "../../lib/db";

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
  const [dataNotice, setDataNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void getOllamaSettings()
      .then((saved) => {
        if (cancelled || !saved) return;
        if (saved.baseUrl) setBaseUrl(saved.baseUrl);
        if (saved.model) setModel(saved.model);
        if (typeof saved.contextLen === "number" && saved.contextLen > 0) {
          setContextLen(saved.contextLen);
        }
      })
      .catch(() => undefined);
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
        setTestState(classifyStatus(undefined, false, true));
        return;
      }
      const data = (await statusRes.json()) as {
        ok?: unknown;
        models?: unknown;
      };
      const list = Array.isArray(data.models)
        ? (data.models as unknown[]).filter(
            (m): m is string => typeof m === "string",
          )
        : modelList;
      const ok = data.ok === true;
      setTestState(
        classifyStatus(
          ok ? { ok, models: list } : { ok: false, models: [] },
          false,
        ),
      );
      if (modelList.length > 0 && !modelList.includes(model)) {
        setModel(modelList[0]);
      }
    } catch {
      setTestState(classifyStatus(undefined, false, true));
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
    await saveOllamaSettings({
      baseUrl: baseUrl.trim() || env.ollamaBaseUrl,
      model: model.trim() || env.ollamaModel,
      contextLen: Math.floor(parsed),
    });
    setSaving(false);
    setNotice("設定を保存しました。");
  }

  async function handleExport() {
    setDataNotice(null);
    try {
      const json = await exportJSON();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `newsbrain-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setDataNotice("エクスポートしました。");
    } catch {
      setDataNotice("エクスポートできませんでした。");
    }
  }

  async function handleImportFile(file: File) {
    setDataNotice(null);
    try {
      const text = await file.text();
      const result = await importJSON(text);
      setDataNotice(
        `取り込みました（記事${result.articles}件・カテゴリ${result.categories}件）。`,
      );
    } catch {
      setDataNotice("取り込めませんでした。ファイル形式を確認してください。");
    }
  }

  async function handleClearAll() {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setDataNotice(null);
    try {
      await clearAllData();
      setConfirmClear(false);
      setDataNotice("すべてのデータを削除しました。");
    } catch {
      setDataNotice("削除できませんでした。");
    }
  }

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

      <div className="mt-2 flex flex-col gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
        <h2 className="text-lg font-bold">データ管理</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          保存した記事とカテゴリをJSONで書き出し・取り込みできます。
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
          >
            エクスポート
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
          >
            インポート
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void handleImportFile(f);
            }}
          />
          <button
            type="button"
            onClick={() => void handleClearAll()}
            className="rounded-lg border border-red-300 px-4 py-2 text-sm text-red-600 dark:border-red-800 dark:text-red-400"
          >
            {confirmClear ? "本当に全削除する" : "全削除"}
          </button>
          {confirmClear && (
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-700"
            >
              やめる
            </button>
          )}
        </div>
        {dataNotice && (
          <p role="status" className="text-sm">
            {dataNotice}
          </p>
        )}
      </div>
    </section>
  );
}
