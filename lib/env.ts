export interface AppEnv {
  ollamaBaseUrl: string;
  ollamaModel: string;
  contextLen: number;
}

const DEFAULT_BASE_URL = "http://127.0.0.1:11434";
const DEFAULT_MODEL = "qwen3.5:4b";
const DEFAULT_CONTEXT_LEN = 8192;

export function getEnv(): AppEnv {
  const ollamaBaseUrl =
    process.env.OLLAMA_BASE_URL ??
    process.env.NEXT_PUBLIC_OLLAMA_BASE_URL ??
    DEFAULT_BASE_URL;
  const ollamaModel =
    process.env.OLLAMA_MODEL ??
    process.env.NEXT_PUBLIC_OLLAMA_MODEL ??
    DEFAULT_MODEL;
  const raw = process.env.CONTEXT_LEN ?? process.env.NEXT_PUBLIC_CONTEXT_LEN;
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  const contextLen =
    Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CONTEXT_LEN;
  return { ollamaBaseUrl, ollamaModel, contextLen };
}
