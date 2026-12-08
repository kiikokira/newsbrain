import { NextResponse } from "next/server";
import { AI_MODELS, DEFAULT_AI_MODEL } from "../../../../lib/ai/models";

export async function GET() {
  return NextResponse.json({ models: AI_MODELS, defaultModel: DEFAULT_AI_MODEL });
}
