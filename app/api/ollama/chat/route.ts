import { NextResponse } from "next/server";
import { getEnv } from "../../../../lib/env";
import { assertLocalOllamaUrl, resolveBaseUrl } from "../../../../lib/ollama-server";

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
 */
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

  const base = resolveBaseUrl(body.baseUrl);
  try {
    assertLocalOllamaUrl(base);
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }

  const model = (body.model ?? "").trim() || getEnv().ollamaModel;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: body.messages,
        stream: false,
        ...(body.options ? { options: body.options } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return NextResponse.json(
        {
          message:
            "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。",
        },
        { status: 502 },
      );
    }
    const data: unknown = await res.json().catch(() => null);
    return NextResponse.json(data);
  } catch {
    return NextResponse.json(
      {
        message:
          "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。",
      },
      { status: 502 },
    );
  } finally {
    clearTimeout(timer);
  }
}
