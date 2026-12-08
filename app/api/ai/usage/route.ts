import { NextResponse } from "next/server";
import { DAILY_FREE_NEURONS, usageLevel } from "../../../../lib/ai/usage";
import { getDailyUsage } from "../../../../lib/ai/store";

export async function GET() {
  const daily = await getDailyUsage();
  const remaining = Math.max(0, DAILY_FREE_NEURONS - daily.totalNeurons);
  return NextResponse.json({
    day: daily.day,
    totalNeurons: daily.totalNeurons,
    limit: DAILY_FREE_NEURONS,
    remaining,
    level: usageLevel(daily.totalNeurons, DAILY_FREE_NEURONS),
    byModel: daily.byModel,
    entries: daily.entries,
    // JST 09:00リセット＝UTC 00:00。Cloudflare全体の利用量と本アプリ記録は別物。
    note: "NewsBrain内の記録。残量は毎日09:00(JST)に回復。",
  });
}
