import type { OllamaStatusState } from "../lib/ollama";

const LABEL: Record<OllamaStatusState, string> = {
  connected: "接続中",
  checking: "確認中",
  down: "未接続",
  "no-model": "モデルなし",
  busy: "処理中",
  error: "確認できない",
};

const STYLE: Record<OllamaStatusState, string> = {
  connected: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200",
  checking: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  down: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
  "no-model":
    "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
  busy: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  error: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
};

export function getOllamaMessage(state: OllamaStatusState): string | null {
  if (state === "down") {
    return "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
  }
  if (state === "no-model") {
    return "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
  }
  return null;
}

export default function OllamaBadge({ state }: { state: OllamaStatusState }) {
  const message = getOllamaMessage(state);
  return (
    <span className="inline-flex flex-col gap-1">
      <span
        role="status"
        className={`inline-flex w-fit items-center rounded-full px-3 py-1 text-xs font-medium ${STYLE[state]}`}
      >
        Ollama: {LABEL[state]}
      </span>
      {message && (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {message}
        </span>
      )}
    </span>
  );
}
