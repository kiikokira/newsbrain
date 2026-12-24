/**
 * 客観問題生成へ渡すソース文の組み立て（クライアント安全・純粋関数）。
 * 抜粋を先頭に置き、残りの予算で要約・要点・背景を連結して4000字以内に収める。
 */
import type { Overview } from "./schemas";

export const QUIZ_SOURCE_LIMIT = 4000;

/** 抜粋（記事本文由来）に割り当てる最大文字数。 */
const EXCERPT_LIMIT = 1500;

type QuizSourceOverview = Pick<Overview, "summary" | "points" | "background">;

function joinNonEmpty(parts: readonly string[]): string {
  return parts
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join("\n\n");
}

export function buildQuizSourceText(
  overview: QuizSourceOverview,
  excerpts?: string[],
): string {
  const excerptText = joinNonEmpty(excerpts ?? []).slice(0, EXCERPT_LIMIT);
  const overviewText = joinNonEmpty([
    overview.summary,
    ...overview.points,
    overview.background,
  ]);
  const separator = excerptText !== "" && overviewText !== "" ? "\n\n" : "";
  const remaining = Math.max(
    0,
    QUIZ_SOURCE_LIMIT - excerptText.length - separator.length,
  );
  return `${excerptText}${separator}${overviewText.slice(0, remaining)}`.slice(
    0,
    QUIZ_SOURCE_LIMIT,
  );
}
