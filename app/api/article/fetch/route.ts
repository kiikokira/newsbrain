import { NextResponse } from "next/server";
import { ArticleError, fetchArticle } from "../../../../lib/fetchArticle";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "URLを指定してください", code: "INVALID_URL" },
      { status: 400 },
    );
  }
  const url = (body as { url?: unknown } | null)?.url;
  if (typeof url !== "string" || url.trim() === "") {
    return NextResponse.json(
      { error: "URLを指定してください", code: "INVALID_URL" },
      { status: 400 },
    );
  }

  try {
    const article = await fetchArticle(url.trim());
    return NextResponse.json(article);
  } catch (e) {
    if (e instanceof ArticleError) {
      return NextResponse.json(
        { error: e.message, code: e.code },
        { status: e.status },
      );
    }
    return NextResponse.json(
      { error: "記事の取得に失敗しました", code: "FETCH_FAILED" },
      { status: 502 },
    );
  }
}
