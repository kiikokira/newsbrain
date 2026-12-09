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
import {
  getAiSettings,
  saveAiSettings,
} from "../../lib/repo/aiSettings";
import { DEFAULT_AI_MODEL } from "../../lib/ai/models";
import { clearAllData, exportJSON, importJSON } from "../../lib/db";
import {
  fetchMe,
  login as syncLogin,
  logout as syncLogout,
  pullAll,
  pushAll,
  setupPassword,
} from "../../lib/sync/client";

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

  const [aiModel, setAiModel] = useState<string>(DEFAULT_AI_MODEL);
  const [aiChoices, setAiChoices] = useState<{ id: string; label: string }[]>([]);
  const [aiSaving, setAiSaving] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiUsage, setAiUsage] = useState<{
    totalNeurons: number;
    limit: number;
    remaining: number;
    level: string;
    byModel?: Record<string, number>;
    entries?: number;
    day?: string;
  } | null>(null);
  const [aiUpdatedAt, setAiUpdatedAt] = useState<string | null>(null);
  const [aiUsageError, setAiUsageError] = useState<string | null>(null);
  const [aiRefreshing, setAiRefreshing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResults, setVerifyResults] = useState<
    { model: string; ok: boolean; text?: string; error?: string }[]
  >([]);

  const [syncMode, setSyncMode] = useState<string>("local");
  const [syncInit, setSyncInit] = useState(false);
  const [syncUser, setSyncUser] = useState<string | null>(null);
  const [syncPass, setSyncPass] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getAiSettings()
      .then((s) => {
        if (!cancelled) setAiModel(s.model);
      })
      .catch(() => undefined);
    void fetch("/api/ai/models", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { models?: { id: string; label: string }[] }) => {
        if (!cancelled && Array.isArray(d.models)) setAiChoices(d.models);
      })
      .catch(() => undefined);
    const loadUsage = () => {
      void fetch("/api/ai/usage", { cache: "no-store" })
        .then((r) => {
          if (!r.ok) throw new Error(`usage fetch failed: ${r.status}`);
          return r.json();
        })
        .then((d) => {
          if (!cancelled) {
            setAiUsage(d);
            setAiUpdatedAt(new Date().toLocaleTimeString("ja-JP"));
            setAiUsageError(null);
          }
        })
        .catch(() => {
          if (!cancelled) setAiUsageError("使用量を取得できませんでした。");
        });
    };
    loadUsage();
    // リアルタイム更新: 15秒ポーリング＋タブ復帰・フォーカス時に再取得
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") loadUsage();
    }, 15_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") loadUsage();
    };
    const onFocus = () => loadUsage();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    void fetchMe()
      .then((m) => {
        if (!cancelled) {
          setSyncMode(m.mode);
          setSyncInit(m.initialized);
          setSyncUser(m.user);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  async function fetchAiUsage() {
    const res = await fetch("/api/ai/usage", { cache: "no-store" });
    if (!res.ok) throw new Error(`usage fetch failed: ${res.status}`);
    const d = (await res.json()) as {
      totalNeurons: number;
      limit: number;
      remaining: number;
      level: string;
      byModel?: Record<string, number>;
      entries?: number;
      day?: string;
    };
    setAiUsage(d);
    setAiUpdatedAt(new Date().toLocaleTimeString("ja-JP"));
    setAiUsageError(null);
    return d;
  }

  async function refreshAiUsageManual() {
    setAiRefreshing(true);
    try {
      await fetchAiUsage();
    } catch {
      setAiUsageError("使用量を取得できませんでした。");
    } finally {
      setAiRefreshing(false);
    }
  }

  function resetCountdown(): string {
    const now = new Date();
    const nextUtcMidnight = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1,
        0,
        0,
        0,
      ),
    );
    const diffMs = Math.max(0, nextUtcMidnight.getTime() - now.getTime());
    const h = Math.floor(diffMs / 3_600_000);
    const m = Math.floor((diffMs % 3_600_000) / 60_000);
    return `${h}時間${m}分`;
  }

  async function handleAiSave() {
    setAiSaving(true);
    setAiNotice(null);
    try {
      await saveAiSettings({ model: aiModel });
      setAiNotice("AIモデルを保存しました。保存済み記事は消えません。");
    } catch {
      setAiNotice("AIモデルの保存に失敗しました。");
    } finally {
      setAiSaving(false);
    }
  }

  async function handleVerify() {
    setVerifying(true);
    setVerifyResults([]);
    try {
      const res = await fetch("/api/ai/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => null)) as {
        results?: { model: string; ok: boolean; text?: string; error?: string }[];
      } | null;
      if (data && Array.isArray(data.results)) setVerifyResults(data.results);
      try {
        await fetchAiUsage();
      } catch {
        setAiUsageError("使用量を取得できませんでした。");
      }
    } catch {
      setVerifyResults([]);
    } finally {
      setVerifying(false);
    }
  }

  async function refreshSync() {
    try {
      const m = await fetchMe();
      setSyncMode(m.mode);
      setSyncInit(m.initialized);
      setSyncUser(m.user);
    } catch {
      // 無視
    }
  }

  async function handleSyncSetup() {
    setSyncBusy(true);
    setSyncNotice(null);
    try {
      await setupPassword(syncPass);
      setSyncPass("");
      await refreshSync();
      setSyncNotice("パスワードを登録しました。");
    } catch (e) {
      setSyncNotice(e instanceof Error ? e.message : "登録できませんでした");
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleSyncLogin() {
    setSyncBusy(true);
    setSyncNotice(null);
    try {
      await syncLogin(syncPass);
      setSyncPass("");
      await refreshSync();
      setSyncNotice("ログインしました。");
    } catch (e) {
      setSyncNotice(e instanceof Error ? e.message : "ログインできませんでした");
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleSyncLogout() {
    setSyncBusy(true);
    try {
      await syncLogout();
      await refreshSync();
      setSyncNotice("ログアウトしました。");
    } finally {
      setSyncBusy(false);
    }
  }

  async function handlePush() {
    setSyncBusy(true);
    setSyncNotice(null);
    try {
      const n = await pushAll();
      setSyncNotice(`クラウドに保存しました（記事${n}件）。`);
    } catch (e) {
      setSyncNotice(e instanceof Error ? e.message : "同期できませんでした");
    } finally {
      setSyncBusy(false);
    }
  }

  async function handlePull() {
    setSyncBusy(true);
    setSyncNotice(null);
    try {
      const n = await pullAll();
      setSyncNotice(`クラウドから取得しました（記事${n}件）。`);
    } catch (e) {
      setSyncNotice(e instanceof Error ? e.message : "取得できませんでした");
    } finally {
      setSyncBusy(false);
    }
  }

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
      {syncMode === "d1" ? (
        <p className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100">
          公開版ではOllamaは使いません。下の「クラウドAI（Workers
          AI）」が有効です。赤い「未接続」が出ても無視してOKです。
        </p>
      ) : (
        <OllamaBadge state={headerStatus.state} />
      )}

      <h2 className="text-lg font-bold">ローカルAI（Ollama・自宅PC用）</h2>
      <p className="-mt-2 text-xs text-slate-500 dark:text-slate-400">
        自宅PCで `npm run dev` するときだけ使います。公開版では不要です。
      </p>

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
        <h2 className="text-lg font-bold">クラウドAI（Workers AI）</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          本番はここで選んだモデルを使います。APIキー不要。保存済み記事は消えません。有料モデルへの自動切替はしません。
        </p>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">モデル選択</span>
          <select
            value={aiModel}
            onChange={(e) => setAiModel(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
          >
            {(aiChoices.length > 0
              ? aiChoices
              : [{ id: DEFAULT_AI_MODEL, label: DEFAULT_AI_MODEL }]
            ).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleAiSave()}
            disabled={aiSaving}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
          >
            {aiSaving ? "保存中…" : "AIモデルを保存"}
          </button>
          <button
            type="button"
            onClick={() => void handleVerify()}
            disabled={verifying}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-slate-700"
          >
            {verifying ? "検証中…" : "疎通を検証（少量消費）"}
          </button>
        </div>
        {aiNotice && (
          <p role="status" className="text-sm">
            {aiNotice}
          </p>
        )}
        {aiUsageError && !aiUsage && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {aiUsageError}
          </p>
        )}
        {aiUsage &&
          (() => {
            const used = aiUsage.totalNeurons ?? 0;
            const limit = aiUsage.limit > 0 ? aiUsage.limit : 1;
            const pct = Math.min(100, Math.round((used / limit) * 100));
            const levelMeta: Record<string, { label: string; bar: string; badge: string }> = {
              ok: {
                label: "残量十分",
                bar: "bg-emerald-500",
                badge:
                  "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100",
              },
              warn: {
                label: "残りわずか",
                bar: "bg-amber-500",
                badge:
                  "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100",
              },
              "strong-warn": {
                label: "残りごくわずか",
                bar: "bg-orange-500",
                badge:
                  "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-100",
              },
              exhausted: {
                label: "使い切り",
                bar: "bg-red-500",
                badge:
                  "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100",
              },
            };
            const meta = levelMeta[aiUsage.level] ?? levelMeta.ok;
            const byModelEntries = aiUsage.byModel
              ? Object.entries(aiUsage.byModel).sort((a, b) => b[1] - a[1])
              : [];
            return (
              <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">
                    本日の使用量: {used} / {aiUsage.limit} Neurons（残{aiUsage.remaining}・
                    {pct}%使用）
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-xs font-medium ${meta.badge}`}
                  >
                    {meta.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => void refreshAiUsageManual()}
                    disabled={aiRefreshing}
                    className="rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:opacity-50 dark:border-slate-700"
                  >
                    {aiRefreshing ? "更新中…" : "今すぐ更新"}
                  </button>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="AI無料枠の使用率"
                  className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
                >
                  <div className={`h-full rounded-full ${meta.bar}`} style={{ width: `${pct}%` }} />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  あと{resetCountdown()}で回復（毎日09:00 JST）。15秒ごとに自動更新・タブ復帰時にも更新。
                  {typeof aiUsage.entries === "number" ? `今日の利用回数: ${aiUsage.entries}回。` : ""}
                  {aiUpdatedAt ? `最終更新: ${aiUpdatedAt}` : ""}
                  {aiUsageError ? `（${aiUsageError}）` : ""}
                </p>
                {byModelEntries.length > 0 && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    モデル別: {byModelEntries.map(([m, n]) => `${m}: ${n}`).join(" / ")}
                  </p>
                )}
              </div>
            );
          })()}
        {verifyResults.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {verifyResults.map((r) => (
              <li key={r.model}>
                {r.model}: {r.ok ? `OK（${r.text ?? ""}）` : `NG（${r.error ?? ""}）`}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-2 flex flex-col gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
        <h2 className="text-lg font-bold">同期（PC・スマホ共有）</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {syncMode === "local"
            ? "ローカル動作中です（この端末のみ）。デプロイ後にクラウド同期が有効になります。"
            : syncInit
              ? `クラウド同期：${syncUser ? "ログイン中" : "未ログイン"}`
              : "初回はパスワード（8文字以上）を登録してください。"}
        </p>
        {syncMode !== "local" && (
          <>
            {!syncInit ? (
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">初回パスワード登録</span>
                <span className="flex gap-2">
                  <input
                    type="password"
                    value={syncPass}
                    onChange={(e) => setSyncPass(e.target.value)}
                    autoComplete="new-password"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSyncSetup()}
                    disabled={syncBusy || syncPass.length < 8}
                    className="shrink-0 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                  >
                    登録
                  </button>
                </span>
              </label>
            ) : syncUser ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handlePush()}
                  disabled={syncBusy}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                >
                  クラウドに保存
                </button>
                <button
                  type="button"
                  onClick={() => void handlePull()}
                  disabled={syncBusy}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-slate-700"
                >
                  クラウドから取得
                </button>
                <button
                  type="button"
                  onClick={() => void handleSyncLogout()}
                  disabled={syncBusy}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-50 dark:border-slate-700"
                >
                  ログアウト
                </button>
              </div>
            ) : (
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">パスワード</span>
                <span className="flex gap-2">
                  <input
                    type="password"
                    value={syncPass}
                    onChange={(e) => setSyncPass(e.target.value)}
                    autoComplete="current-password"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSyncLogin()}
                    disabled={syncBusy || syncPass === ""}
                    className="shrink-0 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
                  >
                    ログイン
                  </button>
                </span>
              </label>
            )}
            {syncNotice && (
              <p role="status" className="text-sm">
                {syncNotice}
              </p>
            )}
          </>
        )}
      </div>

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
