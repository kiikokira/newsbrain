import { NextResponse } from "next/server";
import { checkOllama, classifyStatus, resolveBaseUrl } from "../../../../lib/ollama";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const override = url.searchParams.get("baseUrl") ?? undefined;
  try {
    const result = await checkOllama(override);
    const state = classifyStatus(result, false);
    return NextResponse.json({
      state,
      models: result.models,
      baseUrl: resolveBaseUrl(override),
    });
  } catch {
    return NextResponse.json(
      { state: "error", models: [], message: "確認できない" },
      { status: 500 },
    );
  }
}
