import { NextResponse } from "next/server";
import { createSession, hasD1, sessionCookieHeader, verifyLogin } from "../../../../lib/auth/server";

export async function POST(request: Request) {
  if (!hasD1()) return NextResponse.json({ message: "デプロイ環境でのみ有効です" }, { status: 400 });
  let body: { password?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }
  if (typeof body.password !== "string" || body.password === "") {
    return NextResponse.json({ message: "確認できない" }, { status: 400 });
  }
  const user = await verifyLogin(body.password);
  if (!user) return NextResponse.json({ message: "パスワードが違います" }, { status: 401 });
  const { token, expiresAt } = await createSession(user.id);
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", sessionCookieHeader(token, expiresAt));
  return res;
}
