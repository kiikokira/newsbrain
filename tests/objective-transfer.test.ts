import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  QUIZ_TRANSFER_PROMPT_VERSION,
  buildQuizTransferMessages,
} from "../lib/prompts";
import type { ObjectiveQuiz } from "../lib/schemas";
import { clearQuizBankMemoryForTests } from "../lib/quiz-bank";

const mockedChat = vi.hoisted(() => vi.fn());

vi.mock("../lib/ai/routeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ai/routeChat")>();
  return { ...actual, chatAndRecord: mockedChat };
});

import {
  POST,
  UNKNOWN_MESSAGE,
} from "../app/api/analyze/transfer/route";

const C1 = "天気は晴れだった。";
const C2 = "売上は1000億円、前年比20%だった。";
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

/** data_reading の検証を通る選択問題。数値は 1000 のみを含む。 */
const dataReadingQuestion = (overrides: Partial<ObjectiveQuiz> = {}): ObjectiveQuiz =>
  ({
    mode: "choice",
    format: "data_reading",
    prompt: "資料から確実に言えることはどれか。",
    material: "売上は1000億円だった。",
    options: [
      { id: "o1", text: "売上は1000億円だった。" },
      { id: "o2", text: "売上は1000億円を下回った。" },
      { id: "o3", text: "売上は1000億円を大きく超えた。" },
    ],
    answerId: "o1",
    explanation: {
      correct: "資料に売上1000億円と記載されている。",
      wrongChoices: [
        { optionId: "o2", reason: "資料の1000億円と矛盾する。" },
        { optionId: "o3", reason: "資料の1000億円と矛盾する。" },
      ],
      essayTip: "資料の記述と推測を区別する。",
      background: "背景知識。",
    },
    ...overrides,
  }) as ObjectiveQuiz;

const keyPointQuestion = (): ObjectiveQuiz => ({
  mode: "choice",
  format: "key_point",
  prompt: "筆者の最も伝えたい主張はどれか。",
  options: [
    { id: "o1", text: "表面的なテーマ" },
    { id: "o2", text: "本質的な主張" },
    { id: "o3", text: "本文にない主張" },
  ],
  answerId: "o2",
  explanation: {
    correct: "本文で本質的な主張として述べられている。",
    wrongChoices: [
      { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ],
    essayTip: "主張とテーマを区別する。",
    background: "背景知識。",
  },
});

const SOURCE_QUESTION = "元の問題文はどれか。";

async function postTransfer(body: Record<string, unknown>): Promise<Response> {
  return POST(
    new Request("http://localhost/api/analyze/transfer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: "data_reading",
    sourceQuestion: SOURCE_QUESTION,
    candidates: [
      { id: "c1", text: C1 },
      { id: "c2", text: C2 },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  clearQuizBankMemoryForTests();
  mockedChat.mockReset();
});

describe("quiz transfer prompt", () => {
  it("版がquiz-transfer-v1で、候補ID・1候補のみ・形式一致・数値禁止を指示する", () => {
    expect(QUIZ_TRANSFER_PROMPT_VERSION).toBe("quiz-transfer-v1");
    const messages = buildQuizTransferMessages({
      format: "data_reading",
      sourceQuestion: SOURCE_QUESTION,
      candidates: [
        { id: "c1", text: C1 },
        { id: "c2", text: C2 },
      ],
    });
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    const system = messages[0].content;
    const all = messages.map((m) => m.content).join("\n");

    expect(system).toContain("1つだけ");
    expect(system).toContain("混ぜ");
    expect(system).toContain("candidateId");
    expect(system).toContain("mode");
    expect(system).toContain("数値");
    expect(system).toContain("単純コピー");
    expect(system).toContain("1問のみ");
    expect(system).toContain("data_reading");
    expect(system).toContain("使われないグループがあってもよい");

    for (const id of ["c1", "c2"]) {
      expect(all).toContain(id);
    }
    expect(all).toContain(C1);
    expect(all).toContain(C2);
    expect(all).toContain(SOURCE_QUESTION);
    expect(all).toContain("data_reading");
  });
});

describe("POST /api/analyze/transfer", () => {
  it("有効な入力で1回生成し、選ばれた候補の数値グラウンディングを通った問題を返す", async () => {
    mockedChat.mockResolvedValue(
      JSON.stringify({ candidateId: "c2", question: dataReadingQuestion() }),
    );
    const res = await postTransfer(validBody());
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      candidateId: string;
      question: ObjectiveQuiz;
      fromCache: boolean;
    };
    expect(body.candidateId).toBe("c2");
    expect(body.question).toEqual(dataReadingQuestion());
    expect(body.fromCache).toBe(false);
    expect(mockedChat).toHaveBeenCalledTimes(1);
    const [messages, opts] = mockedChat.mock.calls[0];
    expect(messages[0].content).toContain("candidateId");
    expect(messages[1].content).toContain(C1);
    expect(messages[1].content).toContain(C2);
    expect(opts).toMatchObject({ maxTokens: 4096, kind: "quiz" });
  });

  it("AIのwrongChoicesのtext表記揺れを正規化し、1回で200を返す", async () => {
    const drifted = clone(dataReadingQuestion()) as Record<string, any>;
    drifted.explanation.wrongChoices = [
      { optionId: "o2", text: "資料の1000億円と矛盾する。" },
      { optionId: "o3", text: "資料の1000億円と矛盾する。" },
    ];
    mockedChat.mockResolvedValue(
      JSON.stringify({ candidateId: "c2", question: drifted }),
    );

    const res = await postTransfer(validBody());

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      candidateId: string;
      question: ObjectiveQuiz;
      fromCache: boolean;
    };
    expect(body.candidateId).toBe("c2");
    expect(body.fromCache).toBe(false);
    expect(body.question).toEqual(dataReadingQuestion());
    expect(mockedChat).toHaveBeenCalledTimes(1);
  });

  it("wrongChoicesの未知キーは正規化で消さず修復再試行の後502で拒否する", async () => {
    const drifted = clone(dataReadingQuestion()) as Record<string, any>;
    drifted.explanation.wrongChoices[0] = {
      optionId: "o2",
      text: "資料の1000億円と矛盾する。",
      unexpected: "x",
    };
    mockedChat.mockResolvedValue(
      JSON.stringify({ candidateId: "c2", question: drifted }),
    );

    const res = await postTransfer(validBody());

    expect(res.status).toBe(502);
    const body = (await res.json()) as {
      message?: string;
      question?: unknown;
      candidateId?: unknown;
    };
    expect(body.question).toBeUndefined();
    expect(body.candidateId).toBeUndefined();
    expect(body.message).toBe(UNKNOWN_MESSAGE);
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("同じ入力の2回目はバンクから返しAIを呼ばない", async () => {
    mockedChat.mockResolvedValue(
      JSON.stringify({ candidateId: "c2", question: dataReadingQuestion() }),
    );
    const first = await postTransfer(validBody());
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      candidateId: string;
      question: ObjectiveQuiz;
    };

    const second = await postTransfer(validBody());
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as {
      candidateId: string;
      question: ObjectiveQuiz;
      fromCache: boolean;
    };
    expect(secondBody.fromCache).toBe(true);
    expect(secondBody.candidateId).toBe(firstBody.candidateId);
    expect(secondBody.question).toEqual(firstBody.question);
    expect(mockedChat).toHaveBeenCalledTimes(1);
  });

  it("候補にないcandidateIdは修復再試行1回の後、502で偽問題を返さない", async () => {
    const invalid = JSON.stringify({
      candidateId: "c9",
      question: dataReadingQuestion(),
    });
    mockedChat.mockResolvedValue(invalid);
    const res = await postTransfer(validBody());
    expect(res.status).toBe(502);
    const body = (await res.json()) as {
      message?: string;
      question?: unknown;
      candidateId?: unknown;
    };
    expect(body.question).toBeUndefined();
    expect(body.candidateId).toBeUndefined();
    expect(body.message).toBe(UNKNOWN_MESSAGE);
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("要求形式と違うquestionは修復再試行1回の後、502", async () => {
    mockedChat.mockResolvedValue(
      JSON.stringify({ candidateId: "c2", question: keyPointQuestion() }),
    );
    const res = await postTransfer(validBody());
    expect(res.status).toBe(502);
    const body = (await res.json()) as { question?: unknown; message?: string };
    expect(body.question).toBeUndefined();
    expect(body.message).toBe(UNKNOWN_MESSAGE);
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("選ばれた候補c2にない数値を含むquestionは修復再試行1回の後、502", async () => {
    const bad = dataReadingQuestion({
      prompt: "売上は9999億円だった。",
    } as Partial<ObjectiveQuiz>);
    mockedChat.mockResolvedValue(
      JSON.stringify({ candidateId: "c2", question: bad }),
    );
    const res = await postTransfer(validBody());
    expect(res.status).toBe(502);
    const body = (await res.json()) as { question?: unknown; message?: string };
    expect(body.question).toBeUndefined();
    expect(body.message).toBe(UNKNOWN_MESSAGE);
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("1回目が不正でも2回目が正常なら修復再試行で成功する", async () => {
    mockedChat
      .mockResolvedValueOnce(
        JSON.stringify({ candidateId: "c9", question: dataReadingQuestion() }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({ candidateId: "c2", question: dataReadingQuestion() }),
      );
    const res = await postTransfer(validBody());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { candidateId: string };
    expect(body.candidateId).toBe("c2");
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("成功したがらない場合はキャッシュされず、次のリクエストで再生成される", async () => {
    mockedChat
      .mockResolvedValueOnce(
        JSON.stringify({ candidateId: "c2", question: keyPointQuestion() }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({ candidateId: "c2", question: keyPointQuestion() }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({ candidateId: "c2", question: dataReadingQuestion() }),
      );
    const first = await postTransfer(validBody());
    expect(first.status).toBe(502);
    const second = await postTransfer(validBody());
    expect(second.status).toBe(200);
    expect(mockedChat).toHaveBeenCalledTimes(3);
  });

  it("候補0件・4件・空文字・不正format・ID重複・長すぎるテキストは400でAIを呼ばない", async () => {
    const invalidBodies: Record<string, unknown>[] = [
      validBody({ candidates: [] }),
      validBody({
        candidates: [
          { id: "c1", text: "a" },
          { id: "c2", text: "b" },
          { id: "c3", text: "c" },
          { id: "c4", text: "d" },
        ],
      }),
      validBody({ candidates: [{ id: "c1", text: "   " }] }),
      validBody({ candidates: [{ id: "", text: "本文" }] }),
      validBody({ format: "invalid_format" }),
      validBody({ sourceQuestion: "   " }),
      validBody({ sourceQuestion: "あ".repeat(401) }),
      validBody({ candidates: [{ id: "c".repeat(65), text: C1 }] }),
      validBody({
        candidates: [
          { id: "c1", text: "a" },
          { id: "c1", text: "b" },
        ],
      }),
      validBody({ candidates: [{ id: "c1", text: "あ".repeat(1501) }] }),
      validBody({
        candidates: [
          { id: "c1", text: "あ".repeat(1500) },
          { id: "c2", text: "い".repeat(1500) },
          { id: "c3", text: "う".repeat(1500) },
        ],
      }),
    ];
    for (const body of invalidBodies) {
      const res = await postTransfer(body);
      expect(res.status).toBe(400);
    }
    expect(mockedChat).not.toHaveBeenCalled();
  });

  it("上限ちょうどのsourceQuestion 400字・候補ID 64字は受け付ける", async () => {
    const longQuestion = "問".repeat(400);
    const longId = "c".repeat(64);
    mockedChat.mockResolvedValue(
      JSON.stringify({
        candidateId: longId,
        question: dataReadingQuestion(),
      }),
    );
    const res = await postTransfer(
      validBody({
        sourceQuestion: longQuestion,
        candidates: [{ id: longId, text: C2 }],
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { candidateId: string };
    expect(body.candidateId).toBe(longId);
    expect(mockedChat).toHaveBeenCalledTimes(1);
    const [messages] = mockedChat.mock.calls[0];
    expect(messages[1].content).toContain(longQuestion);
    expect(messages[1].content).toContain(longId);
  });
});
