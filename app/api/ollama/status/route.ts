import { NextResponse } from "next/server";
import { classifyStatus } from "../../../../lib/ollama";
import { checkOllama, resolveBaseUrl } from "../../../../lib/ollama-server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const override = url.searchParams.get("baseUrl") ?? undefined;
  try {
    const result = await checkOllama(override);
    const state = classifyStatus(result, false);
    return NextResponse.json({
      ok: result.ok,
      state,
      models: result.models,
      baseUrl: resolveBaseUrl(override),
    });
  } catch {
    const state = classifyStatus(undefined, false, true);
    return NextResponse.json(
      { ok: false, state, models: [], message: "確認できない" },
      { status: 500 },
    );
  }
}
