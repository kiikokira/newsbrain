/**
 * サーバー専用: Workers AI疎通の最小検証。
 * 無料枠をほぼ消費しないよう各モデル1回・32トークン・直列実行。
 * 結果は ai_usage に kind:"verify" として記録する。
 */
import { NextResponse } from "next/server";
import { AI_MODEL_IDS, isAllowedModel, type AiModelId } from "../../../../lib/ai/models";
import { chatAI } from "../../../../lib/ai/provider";
import { getDailyUsage, recordUsage } from "../../../../lib/ai/store";
import { DAILY_FREE_NEURONS, canRunAI } from "../../../../lib/ai/usage";
import { withSlot } from "../../../../lib/mutex";

const VERIFY_PROMPT = "日本語で「接続OK」とだけ答えてください。";

export async function POST(request: Request) {
  let body: { models?: unknown };
  try {
    body = (await request.json().catch(() => ({}))) as typeof body;
  } catch {
    body = {};
  }
  const requested = Array.isArray(body.models)
    ? (body.models as unknown[]).filter((m): m is AiModelId => typeof m === "string" && isAllowedModel(m))
    : [...AI_MODEL_IDS];
  const targets = requested.slice(0, 3);
  if (targets.length === 0) {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }

  const daily = await getDailyUsage();
  if (!canRunAI(daily.totalNeurons, DAILY_FREE_NEURONS)) {
    return NextResponse.json(
      {
        message: "本日の無料枠を使い切りました。翌09:00(JST)以降に再試行してください。",
        results: [],
        usage: daily,
      },
      { status: 429 },
    );
  }

  const results = await withSlot(async () => {
    const out: Array<{
      model: AiModelId;
      ok: boolean;
      text?: string;
      neurons?: number;
      measured?: boolean;
      error?: string;
    }> = [];
    for (const model of targets) {
      try {
        const r = await chatAI({
          model,
          messages: [{ role: "user", content: VERIFY_PROMPT }],
          maxTokens: 512,
          timeoutMs: 60_000,
          signal: request.signal,
        });
        const inputTokens = Math.ceil(VERIFY_PROMPT.length / 2);
        const outputTokens = Math.ceil((r.text ?? "").length / 2);
        const usage = await recordUsage(
          {
            model,
            inputTokens,
            outputTokens,
            neurons: r.usage?.neurons,
            measured: !!r.usage?.measured,
            kind: "analyze",
            articleId: "verify",
          },
        );
        void usage;
        out.push({
          model,
          ok: true,
          text: r.text.slice(0, 200),
          neurons: r.usage?.neurons,
          measured: !!r.usage?.measured,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "確認できない";
        out.push({ model, ok: false, error: msg.slice(0, 300) });
      }
    }
    return out;
  });

  const after = await getDailyUsage();
  return NextResponse.json({
    results,
    usage: {
      day: after.day,
      totalNeurons: after.totalNeurons,
      remaining: Math.max(0, DAILY_FREE_NEURONS - after.totalNeurons),
      limit: DAILY_FREE_NEURONS,
    },
  });
}
