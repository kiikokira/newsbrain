/**
 * サーバー専用: 記述採点。
 * - 旧カード（type!=="essay"）: Ollamaが0〜100＋理由、70以上が合格目安。
 *   通信は lib/ollama-server の共有ヘルパー chatOllama に集約し、
 *   直接fetchしない。format:"json"＋Zod検証＋修復再試行1回。
 *   厳密一致はOllamaを呼ばず100点で返す。
 * - essay（kind付き）: draft→synth の2-call AI採点（grade-v2-essay）。
 *   厳密一致でもAI採点する（旧の厳密一致即満点はessayに適用しない）。
 *   withSlotで2 callsを一括、timeoutはcall毎、修復再試行はcall毎1回。
 *   usageはcall毎 kind:"grade" で記録、cacheは最終gradeのみ。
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
  GRADE_CALL_TIMEOUT_MS,
  isBindingMissingMessage,
  isFreeExhaustedMessage,
  resolveRequestModel,
} from "../../../../lib/ai/routeChat";
import { withSlot } from "../../../../lib/mutex";
import {
  GRADE_ESSAY_PROMPT_VERSION,
  GRADE_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildGradeEssayDraftMessages,
  buildGradeEssaySynthMessages,
  buildGradeMessages,
} from "../../../../lib/prompts";
import {
  ESSAY_AXES,
  ESSAY_KINDS,
  GradeEssayDraftSchema,
  GradeEssaySchema,
  type EssayKind,
} from "../../../../lib/schemas";
import {
  axesForKind,
  compressExcerpt,
  resolveEssayGrade,
} from "../../../../lib/essay";
import { GRADE_PASS_SCORE, gradeStrict } from "../../../../lib/srs";

export const OLLAMA_DOWN_MESSAGE =
  "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。";
export const NO_MODEL_MESSAGE =
  "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。";
export const UNKNOWN_MESSAGE = "確認できない";

const OLLAMA_TIMEOUT_MS = 120_000;
const NUM_PREDICT = 1024;
/** essay 2-callの1 callあたりの出力上限（synthは6フィード＋参考例600字のため余裕を持たせる）。 */
const ESSAY_NUM_PREDICT = 2048;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** essay採点の既定モデル（設計書Q4: G2 Call1/Call2ともGPT-OSS。client指定modelは検証上書き専用）。 */
const ESSAY_GRADING_DEFAULT_MODEL = "@cf/openai/gpt-oss-120b";

const GradeSchema = z.object({
  score: z.number().int().min(0).max(100),
  reason: z.string().trim().min(1).max(600),
});

type Grade = z.infer<typeof GradeSchema>;

type EssaySynth = z.infer<typeof GradeEssaySchema>;

interface EssayGradeValue {
  axisScores: EssaySynth["axisScores"];
  total: number;
  max: number;
  pass: boolean;
  strengths: string;
  improvements: string;
  howToImprove: string;
  deeper: string;
  improvedExample: string;
  confidence: EssaySynth["confidence"];
  hold: boolean;
  holdReason?: string;
  hallucinationFlags: string[];
}

interface GradeCacheEntry {
  value: Grade;
  expiresAt: number;
}

interface EssayGradeCacheEntry {
  value: EssayGradeValue;
  expiresAt: number;
}

const gradeCache = new Map<string, GradeCacheEntry>();
const essayGradeCache = new Map<string, EssayGradeCacheEntry>();

function cacheKeyFor(answer: string, rubric: string, model: string): string {
  return `${GRADE_PROMPT_VERSION}:${model}:${rubric.length}:${answer.length}:${hashText(`${rubric}\n---\n${answer}`)}`;
}

function essayCacheKeyFor(canonical: string, model: string): string {
  return `${GRADE_ESSAY_PROMPT_VERSION}:${model}:${hashText(canonical)}`;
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

function cacheGetEssayGrade(key: string): EssayGradeValue | null {
  const entry = essayGradeCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    essayGradeCache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSetEssayGrade(key: string, value: EssayGradeValue): void {
  if (essayGradeCache.size > 200) essayGradeCache.clear();
  essayGradeCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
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

interface GradeRequestBody {
  answer?: unknown;
  rubric?: unknown;
  question?: unknown;
  model?: unknown;
  baseUrl?: unknown;
  type?: unknown;
  kind?: unknown;
  axes?: unknown;
  rubricHints?: unknown;
  excerpt?: unknown;
}

/** chat→parse一体で1回だけ修復再試行する（旧経路chatOnceと同型。transport・parse失敗の双方を拾う）。 */
export async function chatParseWithRetry<T>(
  chat: (messages: { role: string; content: string }[]) => Promise<string>,
  messages: { role: string; content: string }[],
  schema: { parse: (value: unknown) => T },
): Promise<{ text: string; data: T }> {
  const attempt = async (extra: { role: string; content: string }[]) => {
    const text = await chat([...messages, ...extra]);
    return { text, data: schema.parse(extractJson(text)) };
  };
  try {
    return await attempt([]);
  } catch {
    // 修復再試行はcall毎1回まで（usageはcall毎に記録される）。
    return await attempt([{ role: "user", content: STAGE_RETRY_SUFFIX }]);
  }
}

/** essay採点要求か（type:"essay"明示またはessay kind付き）。旧review pageはrubricのみでkind無しのため旧経路に残る。 */
function isEssayRequest(body: GradeRequestBody): boolean {
  if (body.type === "essay") return true;
  return (
    typeof body.kind === "string" &&
    (ESSAY_KINDS as readonly string[]).includes(body.kind)
  );
}

function parseEssayInput(body: GradeRequestBody): {
  answer: string;
  question: string;
  kind: EssayKind;
  axes: string[];
  rubricHints: Record<string, string>;
  excerpt: string;
} | null {
  if (typeof body.answer !== "string") return null;
  const answer = body.answer.slice(0, 2000);
  if (answer.trim() === "") return null;
  if (typeof body.kind !== "string") return null;
  if (!(ESSAY_KINDS as readonly string[]).includes(body.kind)) return null;
  const kind = body.kind as EssayKind;
  let axes: string[];
  if (body.axes === undefined) {
    axes = axesForKind(kind);
  } else {
    if (
      !Array.isArray(body.axes) ||
      body.axes.length < 3 ||
      body.axes.length > 4 ||
      new Set(body.axes).size !== body.axes.length ||
      !body.axes.every(
        (a): a is string =>
          typeof a === "string" &&
          (ESSAY_AXES as readonly string[]).includes(a),
      )
    ) {
      return null;
    }
    axes = [...body.axes];
  }
  const rawHints =
    typeof body.rubricHints === "object" && body.rubricHints !== null
      ? (body.rubricHints as Record<string, unknown>)
      : {};
  const rubricHints: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHints)) {
    rubricHints[key] = typeof value === "string" ? value.slice(0, 200) : "";
  }
  const question =
    typeof body.question === "string" ? body.question.slice(0, 300) : "";
  const excerpt = compressExcerpt(
    typeof body.excerpt === "string" ? body.excerpt : "",
  );
  return { answer, question, kind, axes, rubricHints, excerpt };
}

function toGradeErrorResponse(e: unknown) {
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

async function handleEssayGrade(
  request: Request,
  body: GradeRequestBody,
): Promise<ReturnType<typeof NextResponse.json>> {
  const input = parseEssayInput(body);
  if (!input) {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }

  const env = getEnv();
  let model: string;
  let isCloudModel = false;
  try {
    // 未指定は既定GPT-OSS、指定があれば検証上書き（allowlist＋有料遮断は共通）。
    const requested =
      typeof body.model === "string" && body.model.trim() !== ""
        ? body.model
        : ESSAY_GRADING_DEFAULT_MODEL;
    const resolved = resolveRequestModel(requested);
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

  // cacheは最終gradeのみ（key=answer＋rubric相当＋model＋grade-v2-essay）。Call1中間はcacheしない。
  const canonical = JSON.stringify({
    answer: input.answer,
    question: input.question,
    kind: input.kind,
    axes: input.axes,
    rubricHints: input.rubricHints,
    excerpt: input.excerpt,
  });
  const key = essayCacheKeyFor(canonical, model);
  const cached = cacheGetEssayGrade(key);
  if (cached) {
    return NextResponse.json({ ...cached, fromCache: true });
  }

  const draftMessages = buildGradeEssayDraftMessages({
    question: input.question,
    axes: input.axes,
    rubricHints: input.rubricHints,
    excerpt: input.excerpt,
    answer: input.answer,
  });

  try {
    // withSlotはdraft→synthの2 callsを一括で包む（同時実行1）。
    const graded = await withSlot(async (): Promise<EssayGradeValue> => {
      const chatEssay = (messages: { role: string; content: string }[]) =>
        chatAndRecord(messages, {
          model,
          contextLen: env.contextLen,
          maxTokens: ESSAY_NUM_PREDICT,
          signal: request.signal,
          timeoutMs: GRADE_CALL_TIMEOUT_MS,
          kind: "grade",
        });
      const draftResult = await chatParseWithRetry(
        chatEssay,
        draftMessages,
        GradeEssayDraftSchema,
      );
      const draftText = draftResult.text;
      const draft = draftResult.data;
      const synthMessages = buildGradeEssaySynthMessages({
        question: input.question,
        axes: input.axes,
        excerpt: input.excerpt,
        answer: input.answer,
        draftJson: draftText,
      });
      const synthResult = await chatParseWithRetry(
        chatEssay,
        synthMessages,
        GradeEssaySchema,
      );
      const synth = synthResult.data;
      const resolved = resolveEssayGrade(draft, synth, input.axes);
      return {
        axisScores: synth.axisScores,
        total: resolved.total,
        max: resolved.max,
        pass: resolved.pass,
        strengths: synth.strengths,
        improvements: synth.improvements,
        howToImprove: synth.howToImprove,
        deeper: synth.deeper,
        improvedExample: synth.improvedExample,
        confidence: synth.confidence,
        hold: resolved.hold,
        ...(resolved.holdReason ? { holdReason: resolved.holdReason } : {}),
        hallucinationFlags: draft.hallucinationFlags,
      };
    });
    cacheSetEssayGrade(key, graded);
    return NextResponse.json({ ...graded, fromCache: false });
  } catch (e) {
    return toGradeErrorResponse(e);
  }
}

export async function POST(request: Request) {
  let body: GradeRequestBody;
  try {
    body = (await request.json()) as GradeRequestBody;
  } catch {
    return NextResponse.json({ message: UNKNOWN_MESSAGE }, { status: 400 });
  }

  if (isEssayRequest(body)) {
    return handleEssayGrade(request, body);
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
    return toGradeErrorResponse(e);
  }
}
