import { getEnv } from "../../lib/env";

export default function SettingsPage() {
  const env = getEnv();
  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">設定</h1>
      <p className="text-slate-600 dark:text-slate-300">
        Ollamaへの接続設定を変更できます。保存の仕組みは今後のタスクで追加します。
      </p>
      <form className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">接続先URL（OLLAMA_BASE_URL）</span>
          <input
            name="ollamaBaseUrl"
            defaultValue={env.ollamaBaseUrl}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">モデル名（OLLAMA_MODEL）</span>
          <input
            name="ollamaModel"
            defaultValue={env.ollamaModel}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
          />
        </label>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          現在の既定値: {env.ollamaBaseUrl} / {env.ollamaModel}
        </p>
      </form>
    </section>
  );
}
