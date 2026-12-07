import { NextResponse } from "next/server";
import { listModels, resolveBaseUrl } from "../../../../lib/ollama-server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const override = url.searchParams.get("baseUrl") ?? undefined;
  try {
    const models = await listModels(override);
    return NextResponse.json({
      models,
      baseUrl: resolveBaseUrl(override),
    });
  } catch {
    return NextResponse.json(
      { models: [], message: "確認できない" },
      { status: 500 },
    );
  }
}
