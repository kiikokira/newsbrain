import { NextResponse } from "next/server";
import { clearSessionCookieHeader, destroySession, getSessionToken } from "../../../../lib/auth/server";

export async function POST(request: Request) {
  const token = getSessionToken(request);
  if (token) await destroySession(token);
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", clearSessionCookieHeader());
  return res;
}
