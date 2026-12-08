/**
 * サーバー専用: AIプロバイダ抽象。
 * - 開発/既存経路: Ollama（lib/ollama-server.tsへ委譲、挙動は現行維持）
 * - 本番: Cloudflare Workers AI（env.AI binding経由）
 * クライアントからは直接importしないこと。必ず /api 経由。
 */
import { getEnv } from "../env";
import { chatOllama } from "../ollama-server";
import { getBinding } from "../cloudflare/env";
import { isAllowedModel, isBlockedPaidModel, DEFAULT_AI_MODEL, type AiModelId } from "./models";

export type AiProviderId = "ollama" | "workers-ai";

export interface AiMessage {
  role: string;
  content: string;
}

export interface AiChatArgs {
  provider?: AiProviderId;
  model?: string;
  messages: AiMessage[];
  json?: boolean;
  maxTokens?: number;
  contextLen?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface AiChatResult {
  text: string;
  provider: AiProviderId;
  model: AiModelId | string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    neurons?: number;
    measured: boolean;
  };
}

function hasAiBinding(): boolean {
  return getBinding<{ run?: unknown }>("AI") !== null;
}

function resolveProviderAndModel(
  rawModel: string | undefined,
  explicit?: AiProviderId,
): { provider: AiProviderId; model: AiModelId | string } {
  const trimmed = (rawModel ?? "").trim();
  if (explicit) {
    return { provider: explicit, model: resolveModel(trimmed || undefined, explicit) };
  }
  // allowlistのIDが来たらWorkers AIを優先（bindingがあれば本番、なければ後段で亲切エラー）。
  if (trimmed !== "" && (isAllowedModel(trimmed) || isBlockedPaidModel(trimmed))) {
    return { provider: "workers-ai", model: resolveModel(trimmed, "workers-ai") };
  }
  if (trimmed !== "" && !isAllowedModel(trimmed)) {
    // Ollamaモデル名（qwen3.5:4b等）は現行通りOllamaへ。
    return { provider: "ollama", model: trimmed };
  }
  // 未指定時：bindingがあればWorkers AI既定、なければOllama既定（既存互換）。
  if (hasAiBinding()) {
    return { provider: "workers-ai", model: resolveModel(undefined, "workers-ai") };
  }
  return { provider: "ollama", model: resolveModel(undefined, "ollama") };
}

function resolveProvider(explicit?: AiProviderId): AiProviderId {
  if (explicit) return explicit;
  if (hasAiBinding()) return "workers-ai";
  return "ollama";
}

function resolveModel(raw: string | undefined, provider: AiProviderId): AiModelId | string {
  const trimmed = (raw ?? "").trim();
  if (provider === "ollama") {
    return trimmed !== "" ? trimmed : getEnv().ollamaModel;
  }
  const candidate = trimmed !== "" ? trimmed : DEFAULT_AI_MODEL;
  if (isBlockedPaidModel(candidate)) {
    throw new Error("有料モデルはWorkers Freeでは利用できません");
  }
  if (!isAllowedModel(candidate)) {
    throw new Error("許可されていないモデルです");
  }
  return candidate as AiModelId;
}

function contentToText(c: unknown): string | null {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    const parts: string[] = [];
    for (const b of c) {
      if (typeof b === "string") parts.push(b);
      else if (typeof b === "object" && b !== null) {
        const t = (b as Record<string, unknown>).text;
        if (typeof t === "string") parts.push(t);
      }
    }
    if (parts.length > 0) return parts.join("");
  }
  return null;
}

/** reasoning系モデルのthinking置き場（contentがnullの時の代替源）。 */
function reasoningToText(msg: Record<string, unknown>): string | null {
  for (const key of ["reasoning_content", "reasoning"]) {
    const v = msg[key];
    if (typeof v === "string" && v.trim() !== "") return v;
  }
  return null;
}

function extractWorkersText(data: unknown): string {
  if (typeof data === "string") {
    if (data.trim() !== "") return data;
    throw new Error("確認できない");
  }
  if (typeof data === "object" && data !== null) {
    const o = data as Record<string, unknown>;
    // Workers AIはモデルにより {response} / {output} / {result} / OpenAI互換choices を返す。
    if (typeof o.response === "string" && o.response.trim() !== "") return o.response;
    if (typeof o.output === "string" && o.output.trim() !== "") return o.output;
    if (typeof o.result === "string" && (o.result as string).trim() !== "") return o.result as string;
    const choices = o.choices as Array<{ message?: Record<string, unknown>; text?: unknown; delta?: { content?: unknown } }> | undefined;
    if (Array.isArray(choices) && choices.length > 0) {
      const first = choices[0];
      const msg = (first.message ?? {}) as Record<string, unknown>;
      const fromMessage = contentToText(msg.content);
      if (fromMessage !== null && fromMessage.trim() !== "") return fromMessage;
      if (typeof first.text === "string" && first.text.trim() !== "") return first.text;
      const fromDelta = first.delta ? contentToText(first.delta.content) : null;
      if (fromDelta !== null && fromDelta.trim() !== "") return fromDelta;
      // thinkingモデルはcontentがnullでreasoning側にJSONを出すことがある。
      const fromReasoning = reasoningToText(msg);
      if (fromReasoning !== null) return fromReasoning;
    }
    // ネストされたresult/response（例：{result:{response:"..."}}）
    for (const key of ["result", "output", "data"]) {
      const v = o[key];
      if (typeof v === "object" && v !== null) {
        try {
          return extractWorkersText(v);
        } catch {
          // 次の候補へ
        }
      }
    }
  }
  throw new Error("確認できない");
}

function extractWorkersUsage(data: unknown): AiChatResult["usage"] {
  if (typeof data !== "object" || data === null) return { measured: false };
  const o = data as Record<string, unknown>;
  const usage = o.usage as Record<string, unknown> | undefined;
  if (!usage) return { measured: false };
  const inputTokens = typeof usage.prompt_tokens === "number" ? usage.prompt_tokens :
    typeof usage.input_tokens === "number" ? usage.input_tokens : undefined;
  const outputTokens = typeof usage.completion_tokens === "number" ? usage.completion_tokens :
    typeof usage.output_tokens === "number" ? usage.output_tokens : undefined;
  const neurons = typeof usage.neurons === "number" ? usage.neurons :
    typeof (usage as Record<string, unknown>).total_neurons === "number"
      ? ((usage as Record<string, unknown>).total_neurons as number)
      : undefined;
  if (inputTokens === undefined && outputTokens === undefined && neurons === undefined) {
    return { measured: false };
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(neurons !== undefined ? { neurons } : {}),
    measured: neurons !== undefined,
  };
}

async function chatWorkersAI(
  model: string,
  messages: AiMessage[],
  opts: { signal?: AbortSignal; timeoutMs: number; maxTokens?: number; json?: boolean },
): Promise<AiChatResult> {
  const ai = getBinding<{ run: (m: string, i: unknown) => Promise<unknown> }>("AI");
  if (!ai || typeof ai.run !== "function") {
    throw new Error("Workers AI bindingがありません（wrangler deploy環境で実行してください）");
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    // モデルにより入力形式が違うため、汎用の messages 形式で渡す。
    // max_tokensは旧名、max_completion_tokensが新名。両方送り互換を保つ。
    // thinkingはJSON抽出に不要なため無効化し、Neurons消費を抑える。
    const input: Record<string, unknown> = {
      messages,
      chat_template_kwargs: { enable_thinking: false },
    };
    if (opts.maxTokens) {
      input.max_tokens = opts.maxTokens;
      input.max_completion_tokens = opts.maxTokens;
    }
    if (opts.json) input.response_format = { type: "json_object" };
    const data = await ai.run(model, input);
    const text = extractWorkersText(data);
    if (controller.signal.aborted) throw new DOMException("aborted", "AbortError");
    return {
      text,
      provider: "workers-ai",
      model,
      usage: extractWorkersUsage(data),
    };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

/** サーバー専用: プロバイダを自動選択してチャット実行する。 */
export async function chatAI(args: AiChatArgs): Promise<AiChatResult> {
  const timeoutMs = args.timeoutMs ?? 120_000;
  const resolved = resolveProviderAndModel(args.model, args.provider);
  if (resolved.provider === "workers-ai") {
    return chatWorkersAI(String(resolved.model), args.messages, {
      signal: args.signal,
      timeoutMs,
      maxTokens: args.maxTokens,
      json: args.json,
    });
  }
  // Ollama経路（現行維持）。Ollamaモデル名は自由（ローカル開発用）。
  const env = getEnv();
  const model =
    typeof resolved.model === "string" && resolved.model.trim() !== ""
      ? resolved.model
      : env.ollamaModel;
  const contextLen = args.contextLen ?? env.contextLen;
  const data = await chatOllama({
    model,
    messages: args.messages,
    ...(args.json ? { format: "json" as const } : {}),
    options: {
      num_ctx: contextLen,
      ...(args.maxTokens ? { num_predict: args.maxTokens } : {}),
    },
    timeoutMs,
    signal: args.signal,
  });
  const content = (data as { message?: { content?: unknown } } | null)?.message?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new Error("確認できない");
  }
  return { text: content, provider: "ollama", model, usage: { measured: false } };
}
