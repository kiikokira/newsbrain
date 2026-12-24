/**
 * サーバー専用: 別記事への転用問題1問の生成（1回のAI呼び出し＋修復再試行1回）。
 * 通信は lib/ai/routeChat の chatAndRecord 経由（直接fetchしない）。
 * 同時実行1（withSlot）、共有問題バンク（D1/メモリ）で再利用する。
 * 選ばれた候補だけを根拠に検証し、不正な出力からは偽問題を作らず502を返す。
 */
import { NextResponse } from "next/server";
import { getEnv } from "../../../../lib/env";
import {
  assertLocalOllamaUrl,
  OllamaChatError,
  resolveBaseUrl,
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
import { cacheKey, hashArticle } from "../../../../lib/cache";
import {
  QUIZ_TRANSFER_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildQuizTransferMessages,
} from "../../../../lib/prompts";
import {
  OBJECTIVE_QUIZ_FORMATS,
  type ObjectiveQuizFormat,
} from "../../../../lib/objective-quiz";
import { ObjectiveQuizSchema, type ObjectiveQuiz } from "../../../../lib/schemas";
import { ungroundedNumbers } from "../../../../lib/objective-grounding";
import { normalizeObjectiveQuestionInput } from "../../../../lib/quiz-normalize";
import { getQuizBank, putQuizBank } from "../../../../lib/quiz-bank";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const NUM_PREDICT = 4096;
const MAX_CANDIDATES = 3;
const MAX_CANDIDATE_TEXT_CHARS = 1500;
const MAX_TOTAL_CANDIDATE_CHARS = 4000;
const MAX_SOURCE_QUESTION_CHARS = 400;
const MAX_CANDIDATE_ID_CHARS = 64;

interface CandidateInput {
  id: string;
  text: string;
}

interface TransferInput {
  format: ObjectiveQuizFormat;
  sourceQuestion: string;
  candidates: CandidateInput[];
}

interface TransferPayload {
  candidateId: string;
  question: ObjectiveQuiz;
}

interface StageCall {
  model: string;
  contextLen: number;
  signal: AbortSignal;
}

function extractJson(text: unknown): unknown {
  const raw = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("JSONとして読めませんでした");
  return JSON.parse(raw.slice(start, end + 1));
}

async function chatContent(
  messages: ChatOllamaMessage[],
  opts: StageCall,
): Promise<string> {
  return chatAndRecord(messages, {
    model: opts.model,
    contextLen: opts.contextLen,
    maxTokens: NUM_PREDICT,
    signal: opts.signal,
    kind: "quiz",
  });
}

function isObjectiveFormat(value: unknown): value is ObjectiveQuizFormat {
  return (
    typeof value === "string" &&
    (OBJECTIVE_QUIZ_FORMATS as readonly string[]).includes(value)
  );
}

/** 入力契約を検証する。不正ならnull（呼び出し側で400）。 */
function parseTransferInput(body: unknown): TransferInput | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  if (!isObjectiveFormat(record.format)) return null;
  if (typeof record.sourceQuestion !== "string") return null;
  const sourceQuestion = record.sourceQuestion.trim();
  if (sourceQuestion === "") return null;
  if (sourceQuestion.length > MAX_SOURCE_QUESTION_CHARS) return null;
  if (!Array.isArray(record.candidates)) return null;
  if (
    record.candidates.length < 1 ||
    record.candidates.length > MAX_CANDIDATES
  ) {
    return null;
  }

  const candidates: CandidateInput[] = [];
  const seenIds = new Set<string>();
  let totalChars = 0;
  for (const raw of record.candidates) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.text !== "string") return null;
    const id = item.id.trim();
    const text = item.text;
    if (id === "" || text.trim() === "") return null;
    if (id.length > MAX_CANDIDATE_ID_CHARS) return null;
    if (seenIds.has(id)) return null;
    seenIds.add(id);
    if (text.length > MAX_CANDIDATE_TEXT_CHARS) return null;
    totalChars += text.length;
    if (totalChars > MAX_TOTAL_CANDIDATE_CHARS) return null;
    candidates.push({ id, text });
  }
  return { format: record.format, sourceQuestion, candidates };
}

/**
 * `{ candidateId, question }` を検証する。
 * 候補に存在・要求形式一致・元問題の単純コピーでない・選ばれた候補本文だけで
 * 数値グラウンディングを満たすこと。
 */
function parseTransferPayload(
  raw: unknown,
  input: TransferInput,
): TransferPayload | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.candidateId !== "string") return null;
  const chosen = input.candidates.find((c) => c.id === record.candidateId);
  if (!chosen) return null;
  const parsed = ObjectiveQuizSchema.safeParse(
    normalizeObjectiveQuestionInput(record.question),
  );
  if (!parsed.success) return null;
  const question = parsed.data;
  if (question.format !== input.format) return null;
  if (question.prompt.trim() === input.sourceQuestion.trim()) return null;
  if (ungroundedNumbers(question, chosen.text).length > 0) return null;
  return { candidateId: record.candidateId, question };
}

function parseTransferText(text: string, input: TransferInput): TransferPayload | null {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch {
    return null;
  }
  return parseTransferPayload(raw, input);
}

async function readBankedTransfer(
  key: string,
  input: TransferInput,
): Promise<TransferPayload | null> {
  try {
    const payload = await getQuizBank(key);
    if (payload === null) return null;
    return parseTransferPayload(payload, input);
  } catch {
    return null;
  }
}

/** 1回生成し、不正（JSON崩れ・スキーマ不一致・検証不一致）なら修復再試行1回。 */
async function generateTransfer(
  input: TransferInput,
  opts: StageCall,
): Promise<TransferPayload> {
  const messages = buildQuizTransferMessages(input);
  const first = await chatContent(messages, opts);
  const firstPayload = parseTransferText(first, input);
  if (firstPayload) return firstPayload;

  const second = await chatContent(
    [
      ...messages,
      { role: "assistant", content: first },
      { role: "user", content: STAGE_RETRY_SUFFIX },
    ],
    opts,
  );
  const secondPayload = parseTransferText(second, input);
  if (secondPayload) return secondPayload;
  throw new Error(UNKNOWN_MESSAGE);
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  const input = parseTransferInput(body);
  if (!input) {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  const rawBody = body as Record<string, unknown>;
  const env = getEnv();
  let model: string;
  let isCloudModel = false;
  try {
    const resolved = resolveRequestModel(rawBody.model);
    model = resolved.model;
    isCloudModel = resolved.isCloudModel;
  } catch {
    return NextResponse.json(
      { message: "有料モデルはWorkers Freeでは利用できません" },
      { status: 400 },
    );
  }
  if (!isCloudModel) {
    const base = resolveBaseUrl(
      typeof rawBody.baseUrl === "string" ? rawBody.baseUrl : undefined,
    );
    try {
      assertLocalOllamaUrl(base);
    } catch {
      return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
    }
  }

  const key = cacheKey(
    hashArticle(
      JSON.stringify([
        input.format,
        input.sourceQuestion,
        input.candidates.map((c) => [c.id, c.text]),
      ]),
    ),
    model,
    QUIZ_TRANSFER_PROMPT_VERSION,
  );

  const cached = await readBankedTransfer(key, input);
  if (cached) {
    return NextResponse.json({ ...cached, fromCache: true });
  }

  try {
    const result = await withSlot(
      async (): Promise<TransferPayload & { fromCache: boolean }> => {
        const banked = await readBankedTransfer(key, input);
        if (banked) return { ...banked, fromCache: true };
        const opts: StageCall = {
          model,
          contextLen: env.contextLen,
          signal: request.signal,
        };
        const data = await generateTransfer(input, opts);
        try {
          await putQuizBank({
            key,
            promptVersion: QUIZ_TRANSFER_PROMPT_VERSION,
            model,
            payload: data,
          });
        } catch {
          // バンク保存失敗でも生成結果は返す
        }
        return { ...data, fromCache: false };
      },
    );
    return NextResponse.json(result);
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
      return NextResponse.json({ message: FREE_EXHAUSTED_MESSAGE }, { status: 429 });
    }
    if (isBindingMissingMessage(message)) {
      return NextResponse.json({ message: CLOUD_DOWN_MESSAGE }, { status: 502 });
    }
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 502 });
  }
}
