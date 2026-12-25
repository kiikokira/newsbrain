/**
 * サーバー専用: 客観問題の個別フィードバック生成（1回生成＋修復再試行1回）。
 * 通信は lib/ai/routeChat の chatAndRecord 経由（直接fetchしない）。
 * 正誤・正解はサーバーが採点し、クライアントのcorrectは受け取らない。
 * 同時実行1（withSlot）。キャッシュはしない（回答ごとに1回生成）。
 */
import { NextResponse } from "next/server";
import { getEnv } from "../../../../lib/env";
import {
  OllamaChatError,
  type ChatOllamaMessage,
} from "../../../../lib/ollama-server";
import {
  CLOUD_DOWN_MESSAGE,
  FREE_EXHAUSTED_MESSAGE,
  chatAndRecord,
  isBindingMissingMessage,
  isFreeExhaustedMessage,
  resolveRequestModel,
} from "../../../../lib/ai/routeChat";
import { withSlot } from "../../../../lib/mutex";
import {
  STAGE_RETRY_SUFFIX,
  buildObjectiveFeedbackMessages,
} from "../../../../lib/prompts";
import {
  ObjectiveFeedbackSchema,
  ObjectiveQuizSchema,
  ObjectiveResponseSchema,
  type ObjectiveFeedback,
  type ObjectiveQuiz,
  type ObjectiveResponse,
} from "../../../../lib/schemas";
import {
  formatObjectiveResponse,
  gradeObjectiveAnswer,
  isObjectiveResponseComplete,
} from "../../../../lib/objective-grading";
import { normalizeObjectiveQuestionInput } from "../../../../lib/quiz-normalize";
import { FEEDBACK_SOURCE_LIMIT } from "../../../../lib/objective-feedback-client";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const MAX_TOKENS = 1200;
const TIMEOUT_MS = 60_000;

interface FeedbackInput {
  sourceContext: string;
  question: ObjectiveQuiz;
  response: ObjectiveResponse;
}

interface StageCall {
  model: string;
  contextLen: number;
  signal: AbortSignal;
}

/** リクエスト入力を検証する。不正ならnull（呼び出し側で400）。 */
function parseFeedbackInput(body: unknown): FeedbackInput | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }
  const record = body as Record<string, unknown>;
  if (typeof record.sourceContext !== "string") return null;
  if (record.sourceContext.length > FEEDBACK_SOURCE_LIMIT) return null;

  const questionParsed = ObjectiveQuizSchema.safeParse(
    normalizeObjectiveQuestionInput(record.question),
  );
  if (!questionParsed.success) return null;
  const responseParsed = ObjectiveResponseSchema.safeParse(record.response);
  if (!responseParsed.success) return null;
  if (responseParsed.data.mode !== questionParsed.data.mode) return null;
  if (!isObjectiveResponseComplete(questionParsed.data, responseParsed.data)) {
    return null;
  }
  return {
    sourceContext: record.sourceContext,
    question: questionParsed.data,
    response: responseParsed.data,
  };
}

function extractJson(text: unknown): unknown {
  const raw = String(text)
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("JSONとして読めませんでした");
  return JSON.parse(raw.slice(start, end + 1));
}

function parseFeedbackText(text: string): ObjectiveFeedback | null {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return null;
  }
  const parsed = ObjectiveFeedbackSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

async function chatContent(
  messages: ChatOllamaMessage[],
  opts: StageCall,
): Promise<string> {
  return chatAndRecord(messages, {
    model: opts.model,
    contextLen: opts.contextLen,
    maxTokens: MAX_TOKENS,
    timeoutMs: TIMEOUT_MS,
    signal: opts.signal,
    kind: "feedback",
  });
}

/** 1回生成し、不正（JSON崩れ・スキーマ不一致）なら修復再試行1回。 */
async function generateFeedback(
  input: FeedbackInput,
  opts: StageCall,
): Promise<ObjectiveFeedback> {
  const { correct, correctAnswer } = gradeObjectiveAnswer(
    input.question,
    input.response,
  );
  const responseText = formatObjectiveResponse(input.question, input.response);
  const messages = buildObjectiveFeedbackMessages({
    sourceContext: input.sourceContext,
    question: input.question,
    responseText,
    correct,
    correctAnswer,
  });

  const first = await chatContent(messages, opts);
  const firstFeedback = parseFeedbackText(first);
  if (firstFeedback) return firstFeedback;

  const second = await chatContent(
    [
      ...messages,
      { role: "assistant", content: first },
      { role: "user", content: STAGE_RETRY_SUFFIX },
    ],
    opts,
  );
  const secondFeedback = parseFeedbackText(second);
  if (secondFeedback) return secondFeedback;
  throw new Error(UNKNOWN_MESSAGE);
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  const input = parseFeedbackInput(body);
  if (!input) {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }

  const env = getEnv();
  try {
    const { model } = resolveRequestModel(undefined);
    const feedback = await withSlot(async (): Promise<ObjectiveFeedback> => {
      return generateFeedback(input, {
        model,
        contextLen: env.contextLen,
        signal: request.signal,
      });
    });
    return NextResponse.json({ feedback });
  } catch (e) {
    if (e instanceof OllamaChatError) {
      const message =
        e.code === "NO_MODEL" ? NO_MODEL_MESSAGE : OLLAMA_DOWN_MESSAGE;
      return NextResponse.json({ message }, { status: 502 });
    }
    const message = e instanceof Error ? e.message : UNKNOWN_MESSAGE;
    if (message === NO_MODEL_MESSAGE || message === OLLAMA_DOWN_MESSAGE) {
      return NextResponse.json({ message }, { status: 502 });
    }
    if (isFreeExhaustedMessage(message)) {
      return NextResponse.json(
        { message: FREE_EXHAUSTED_MESSAGE },
        { status: 429 },
      );
    }
    if (isBindingMissingMessage(message)) {
      return NextResponse.json(
        { message: CLOUD_DOWN_MESSAGE },
        { status: 502 },
      );
    }
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 502 });
  }
}
