import { NextResponse } from "next/server";
import { getEnv } from "../../../../lib/env";
import {
  assertLocalOllamaUrl,
  chatOllama,
  OllamaChatError,
  resolveBaseUrl,
} from "../../../../lib/ollama-server";
import { withSlot } from "../../../../lib/mutex";

interface ChatMessage {
  role: string;
  content: string;
}

interface ChatBody {
  model?: string;
  messages?: ChatMessage[];
  baseUrl?: string;
  options?: Record<string, unknown>;
}

/**
 * 汎用チャットプロキシ（Ollama `/api/chat` 準拠、stream:false）。
 * ブラウザは直接Ollamaを呼ばず、必ずこの経路を使う。
 * 通信は lib/ollama-server の共有ヘルパー chatOllama に集約する。
 * AI同時実行1のため共有ミューテックス（lib/mutex）で直列化する。
 */
const OLLAMA_TIMEOUT_MS = 120_000;
export async function POST(request: Request) {
  let body: ChatBody;
  try {
    body = (await request.json()) as ChatBody;
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }

  const model = (body.model ?? "").trim() || getEnv().ollamaModel;

  try {
    assertLocalOllamaUrl(resolveBaseUrl(body.baseUrl));
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }

  const messages = body.messages;

  try {
    const data = await withSlot(() =>
      chatOllama({
        baseUrl: body.baseUrl,
        model,
        messages,
        options: body.options,
        timeoutMs: OLLAMA_TIMEOUT_MS,
        signal: request.signal,
      }),
    );
    return NextResponse.json(data);
  } catch (e) {
    if (e instanceof OllamaChatError) {
      return NextResponse.json({ message: e.message }, { status: 502 });
    }
    return NextResponse.json(
      {
        message:
          "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。",
      },
      { status: 502 },
    );
  }
}
