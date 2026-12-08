import { NextResponse } from "next/server";
import { hasD1, requireUserId, userCount } from "../../../../lib/auth/server";

export async function GET(request: Request) {
  if (!hasD1()) return NextResponse.json({ mode: "local", user: "local" });
  const n = await userCount();
  if (n === 0) return NextResponse.json({ mode: "d1", initialized: false, user: null });
  const userId = await requireUserId(request);
  return NextResponse.json({ mode: "d1", initialized: true, user: userId });
}
