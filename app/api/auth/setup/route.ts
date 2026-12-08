import { NextResponse } from "next/server";
import { createFirstUser, createSession, hasD1, sessionCookieHeader, userCount } from "../../../../lib/auth/server";

export async function GET() {
  if (!hasD1()) return NextResponse.json({ mode: "local" });
  const n = await userCount();
  return NextResponse.json({ mode: "d1", initialized: n > 0 });
}

export async function POST(request: Request) {
  if (!hasD1()) return NextResponse.json({ message: "デプロイ環境でのみ有効です" }, { status: 400 });
  let body: { password?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }
  if (typeof body.password !== "string" || body.password.length < 8) {
    return NextResponse.json({ message: "パスワードは8文字以上にしてください" }, { status: 400 });
  }
  try {
    const { id } = await createFirstUser(body.password);
    const { token, expiresAt } = await createSession(id);
    const res = NextResponse.json({ ok: true });
    res.headers.set("Set-Cookie", sessionCookieHeader(token, expiresAt));
    return res;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "確認できない";
    return NextResponse.json({ message: msg }, { status: 400 });
  }
}
