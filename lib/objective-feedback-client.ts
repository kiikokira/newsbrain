/**
 * 個別フィードバックAPIのクライアント側ヘルパー（クライアント安全: fetchとzodのみ）。
 * 記事の要約・要点・抜粋からAPI用の文脈を組み立て、フィードバックを取得する。
 */
import {
  ObjectiveFeedbackSchema,
  type ObjectiveFeedback,
  type ObjectiveQuiz,
  type ObjectiveResponse,
} from "./schemas";

export const FEEDBACK_SOURCE_LIMIT = 1200;
export const OBJECTIVE_FEEDBACK_ERROR_FALLBACK =
  "個別フィードバックを取得できませんでした。上の解説で確認できます。";

const UNKNOWN_MESSAGE = "確認できない";

export interface FeedbackSourceArticle {
  summary?: string;
  points?: string[];
  excerpt?: string[];
}

/** 記事のsummary・points・excerptを空行区切りで連結し、最大1200字に切り詰める。 */
export function buildFeedbackSourceContext(
  article: FeedbackSourceArticle | null | undefined,
): string {
  if (!article) return "";
  const parts: unknown[] = [
    article.summary,
    ...(Array.isArray(article.points) ? article.points : []),
    ...(Array.isArray(article.excerpt) ? article.excerpt : []),
  ];
  return parts
    .filter((part): part is string => typeof part === "string")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, FEEDBACK_SOURCE_LIMIT);
}

export interface FetchObjectiveFeedbackInput {
  sourceContext: string;
  question: ObjectiveQuiz;
  response: ObjectiveResponse;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 個別フィードバックAPIにPOSTし、検証済みのフィードバックを返す。 */
export async function fetchObjectiveFeedback(
  input: FetchObjectiveFeedbackInput,
): Promise<ObjectiveFeedback> {
  const fetcher = input.fetchImpl ?? fetch;
  const res = await fetcher("/api/analyze/objective-feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sourceContext: input.sourceContext,
      question: input.question,
      response: input.response,
    }),
    signal: input.signal,
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const message =
      isRecord(data) &&
      typeof data.message === "string" &&
      data.message.trim() !== ""
        ? data.message
        : UNKNOWN_MESSAGE;
    throw new Error(message);
  }

  if (!isRecord(data) || !("feedback" in data)) {
    throw new Error(UNKNOWN_MESSAGE);
  }
  const parsed = ObjectiveFeedbackSchema.safeParse(data.feedback);
  if (!parsed.success) throw new Error(UNKNOWN_MESSAGE);
  return parsed.data;
}
