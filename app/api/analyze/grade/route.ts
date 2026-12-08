/**
 * サーバー専用: 記述採点（Ollamaが0〜100＋理由、70以上が合格目安）。
 * 通信は lib/ollama-server の共有ヘルパー chatOllama に集約し、
 * 直接fetchしない。format:"json"＋Zod検証＋修復再試行1回。
 * 厳密一致はOllamaを呼ばず100点で返す。
 * AI不通時は指定文言のみで偽結果なし。
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getEnv } from "../../../../lib/env";
import {
  assertLocalOllamaUrl,
  OllamaChatError,
  resolveBaseUrl,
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
  GRADE_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildGradeMessages,
} from "../../../../lib/prompts";
import { GRADE_PASS_SCORE, gradeStrict } from "../../../../lib/srs";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const OLLAMA_TIMEOUT_MS = 120_000;
const NUM_PREDICT = 1024;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const GradeSchema = z.object({
  score: z.number().int().min(0).max(100),
  reason: z.string().trim().min(1).max(600),
});

type Grade = z.infer<typeof GradeSchema>;

interface GradeCacheEntry {
  value: Grade;
  expiresAt: number;
}

const gradeCache = new Map<string, GradeCacheEntry>();

function cacheKeyFor(answer: string, rubric: string, model: string): string {
  return `${GRADE_PROMPT_VERSION}:${model}:${rubric.length}:${answer.length}:${hashText(`${rubric}\n---\n${answer}`)}`;
}

function hashText(text: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h1 ^= text.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(16);
}

function cacheGetGrade(key: string): Grade | null {
  const entry = gradeCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    gradeCache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSetGrade(key: string, value: Grade): void {
  if (gradeCache.size > 200) gradeCache.clear();
  gradeCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function extractJson(text: string): unknown {
  const raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("JSONとして読めませんでした");
  return JSON.parse(raw.slice(start, end + 1));
}

function extractContent(data: unknown): string {
  const content = (data as { message?: { content?: unknown } } | null)?.message
    ?.content;
  if (typeof content !== "string" || content.trim() === "") {
    throw new Error("JSONとして読めませんでした");
  }
  return content;
}

export async function POST(request: Request) {
  let body: {
    answer?: unknown;
    rubric?: unknown;
    question?: unknown;
    model?: unknown;
    baseUrl?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  if (typeof body.rubric !== "string" || body.rubric.trim() === "") {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  if (typeof body.answer !== "string") {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }
  const answer = body.answer.slice(0, 2000);
  const rubric = body.rubric.slice(0, 2000);
  const question =
    typeof body.question === "string" ? body.question.slice(0, 500) : undefined;

  // 厳密一致はOllamaを呼ばず満点で返す（4択/○×/穴埋めの厳密判定と一致）。
  if (gradeStrict(answer, rubric)) {
    return NextResponse.json({
      score: 100,
      pass: true,
      reason: "【事実】模範解答と一致しました。",
      fromCache: false,
    });
  }

  const env = getEnv();
  let model: string;
  let isCloudModel = false;
  try {
    const resolved = resolveRequestModel(body.model);
    model = resolved.model;
    isCloudModel = resolved.isCloudModel;
  } catch {
    return NextResponse.json({ message: "有料モデルはWorkers Freeでは利用できません" }, { status: 400 });
  }
  if (!isCloudModel) {
    const base = resolveBaseUrl(typeof body.baseUrl === "string" ? body.baseUrl : undefined);
    try {
      assertLocalOllamaUrl(base);
    } catch {
      return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
    }
  }

  const key = cacheKeyFor(answer, rubric, model);
  const cached = cacheGetGrade(key);
  if (cached) {
    return NextResponse.json({
      ...cached,
      pass: cached.score >= GRADE_PASS_SCORE,
      fromCache: true,
    });
  }

  const messages = buildGradeMessages(answer, rubric, question);

  async function chatOnce(extra: { role: string; content: string }[]): Promise<Grade> {
    const text = await chatAndRecord([...messages, ...extra], {
      model,
      contextLen: env.contextLen,
      maxTokens: NUM_PREDICT,
      signal: request.signal,
      kind: "grade",
    });
    return GradeSchema.parse(extractJson(text));
  }

  try {
    const graded = await withSlot(async (): Promise<Grade> => {
      try {
        return await chatOnce([]);
      } catch {
        const text = await chatAndRecord(
          [
            ...messages,
            { role: "user", content: STAGE_RETRY_SUFFIX },
          ],
          {
            model,
            contextLen: env.contextLen,
            maxTokens: NUM_PREDICT,
            signal: request.signal,
            kind: "grade",
          },
        );
        return GradeSchema.parse(extractJson(text));
      }
    });
    cacheSetGrade(key, graded);
    return NextResponse.json({
      ...graded,
      pass: graded.score >= GRADE_PASS_SCORE,
      fromCache: false,
    });
  } catch (e) {
    if (e instanceof OllamaChatError) {
      const message =
        e.code === "NO_MODEL" ? NO_MODEL_MESSAGE : OLLAMA_DOWN_MESSAGE;
      return NextResponse.json({ message }, { status: 502 });
    }
    const message = e instanceof Error ? e.message : UNKNOWN_MESSAGE;
    if (message === FREE_EXHAUSTED_MESSAGE || message === "本日の無料枠を使い切りました。翌09:00(JST)以降に再試行してください。") {
      return NextResponse.json({ message: FREE_EXHAUSTED_MESSAGE }, { status: 429 });
    }
    if (isBindingMissingMessage(message)) {
      return NextResponse.json({ message: CLOUD_DOWN_MESSAGE }, { status: 502 });
    }
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 502 });
  }
}
