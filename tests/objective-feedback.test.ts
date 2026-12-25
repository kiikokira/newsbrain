import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEnv } from "../lib/env";
import { OllamaChatError } from "../lib/ollama-server";
import { OBJECTIVE_FEEDBACK_SYSTEM, STAGE_RETRY_SUFFIX } from "../lib/prompts";
import type {
  ObjectiveFeedback,
  ObjectiveQuiz,
  ObjectiveResponse,
} from "../lib/schemas";
import {
  CLOUD_DOWN_MESSAGE,
  FREE_EXHAUSTED_MESSAGE,
} from "../lib/ai/routeChat";

const mockedChat = vi.hoisted(() => vi.fn());

vi.mock("../lib/ai/routeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ai/routeChat")>();
  return { ...actual, chatAndRecord: mockedChat };
});

import {
  NO_MODEL_MESSAGE,
  OLLAMA_DOWN_MESSAGE,
  POST,
  UNKNOWN_MESSAGE,
} from "../app/api/analyze/objective-feedback/route";

const choiceQuiz: ObjectiveQuiz = {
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
};

const orderQuiz: ObjectiveQuiz = {
  mode: "order",
  format: "cause_order",
  prompt: "原因から結果まで正しい順に並べよ。",
  items: [
    { id: "i1", text: "原因" },
    { id: "i2", text: "発生" },
    { id: "i3", text: "結果" },
  ],
  answerOrder: ["i1", "i2", "i3"],
  explanation: {
    correct: "原因→発生→結果の順である。",
    essayTip: "因果の順序を追う。",
    background: "背景知識。",
  },
};

const classifyQuiz: ObjectiveQuiz = {
  mode: "classify",
  format: "fact_opinion_inference",
  prompt: "各文を事実・意見・推測に分類せよ。",
  groups: [
    { id: "fact", label: "事実" },
    { id: "opinion", label: "意見" },
    { id: "inference", label: "推測" },
  ],
  items: [
    { id: "c1", text: "事実文" },
    { id: "c2", text: "意見文" },
    { id: "c3", text: "推測文" },
  ],
  answer: { c1: "fact", c2: "opinion", c3: "inference" },
  explanation: {
    correct: "客観的記述・評価・見通しを区別する。",
    essayTip: "事実と意見を分ける。",
    background: "背景知識。",
  },
};

const matchQuiz: ObjectiveQuiz = {
  mode: "match",
  format: "perspectives",
  prompt: "立場と当てはまる考え方を対応させよ。",
  lefts: [
    { id: "l1", text: "政府" },
    { id: "l2", text: "企業" },
    { id: "l3", text: "住民" },
  ],
  rights: [
    { id: "r1", text: "規制したい" },
    { id: "r2", text: "両立したい" },
    { id: "r3", text: "心配だ" },
  ],
  answer: { l1: "r1", l2: "r2", l3: "r3" },
  explanation: {
    correct: "各立場の関心に沿って対応する。",
    essayTip: "立場ごとの利害を整理する。",
    background: "背景知識。",
  },
};

const relationQuiz: ObjectiveQuiz = {
  mode: "relation",
  format: "relation_sort",
  prompt: "関係図の各矢印に当てはまるラベルを選べ。",
  nodes: [
    { id: "n1", text: "CO2増加" },
    { id: "n2", text: "気温上昇" },
    { id: "n3", text: "異常気象" },
  ],
  edges: [
    { id: "e1", from: "n1", to: "n2", options: ["原因", "結果"], answer: "原因" },
    { id: "e2", from: "n2", to: "n3", options: ["原因", "結果"], answer: "原因" },
  ],
  explanation: {
    correct: "CO2増加が気温上昇を引き起こし、異常気象を増やす。",
    essayTip: "因果の連鎖を図で表す。",
    background: "背景知識。",
  },
};

const feedback: ObjectiveFeedback = {
  headline: "選択肢の区別を確認",
  diagnosis: "「表面的なテーマ」を選びましたが、正解は「本質的な主張」です。",
  keyDistinction: "テーマと主張を区別する。",
  nextAction: "本文で筆者が繰り返す主張に注目する。",
  essayConnection: "小論文では主張を先に述べる。",
};

const SOURCE_CONTEXT = "記事の文脈: 筆者は本質的な主張を述べている。";

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceContext: SOURCE_CONTEXT,
    question: choiceQuiz,
    response: { mode: "choice", optionId: "o2" },
    ...overrides,
  };
}

function postFeedback(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/analyze/objective-feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  mockedChat.mockReset();
});

describe("POST /api/analyze/objective-feedback", () => {
  it("choice正解で200・feedbackを返し、feedback用プロンプトとオプションで1回呼ぶ", async () => {
    mockedChat.mockResolvedValue(JSON.stringify(feedback));

    const res = await postFeedback(validBody());

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ feedback });
    expect(mockedChat).toHaveBeenCalledTimes(1);
    const [messages, opts] = mockedChat.mock.calls[0] as [
      { role: string; content: string }[],
      Record<string, unknown>,
    ];
    expect(messages[0]).toEqual({
      role: "system",
      content: OBJECTIVE_FEEDBACK_SYSTEM,
    });
    const user = messages[1].content;
    expect(user).toContain(`【記事文脈】\n${SOURCE_CONTEXT}`);
    expect(user).toContain("筆者の最も伝えたい主張はどれか。");
    expect(user).toContain("【利用者の解答】\n本質的な主張");
    expect(user).toContain("【正誤】\n正解");
    expect(user).toContain("【正解】\n本質的な主張");
    expect(opts).toMatchObject({
      maxTokens: 1200,
      timeoutMs: 60_000,
      kind: "feedback",
      contextLen: getEnv().contextLen,
    });
    expect(typeof opts.model).toBe("string");
    expect((opts.model as string).length).toBeGreaterThan(0);
    expect(opts.signal).toBeInstanceOf(AbortSignal);
  });

  it("不正解では誤答選択肢と不正解をプロンプトに入れ、クライアントのcorrect:trueを無視する", async () => {
    mockedChat.mockResolvedValue(JSON.stringify(feedback));

    const res = await postFeedback(
      validBody({
        response: { mode: "choice", optionId: "o1" },
        correct: true,
      }),
    );

    expect(res.status).toBe(200);
    expect(mockedChat).toHaveBeenCalledTimes(1);
    const messages = mockedChat.mock.calls[0][0] as {
      role: string;
      content: string;
    }[];
    const user = messages[1].content;
    expect(user).toContain("【利用者の解答】\n表面的なテーマ");
    expect(user).toContain("【正誤】\n不正解");
    expect(user).toContain("【正解】\n本質的な主張");
  });

  it("5モードすべてでformatObjectiveResponseの表示をプロンプトの回答に使う", async () => {
    const cases: {
      name: string;
      question: ObjectiveQuiz;
      response: ObjectiveResponse;
      expected: string;
    }[] = [
      {
        name: "choice",
        question: choiceQuiz,
        response: { mode: "choice", optionId: "o1" },
        expected: "表面的なテーマ",
      },
      {
        name: "order",
        question: orderQuiz,
        response: { mode: "order", order: ["i2", "i1", "i3"] },
        expected: "発生 → 原因 → 結果",
      },
      {
        name: "classify",
        question: classifyQuiz,
        response: {
          mode: "classify",
          assignments: { c1: "opinion", c2: "fact", c3: "inference" },
        },
        expected: "事実文：意見 / 意見文：事実 / 推測文：推測",
      },
      {
        name: "match",
        question: matchQuiz,
        response: { mode: "match", pairs: { l1: "r2", l2: "r1", l3: "r3" } },
        expected: "政府：両立したい / 企業：規制したい / 住民：心配だ",
      },
      {
        name: "relation",
        question: relationQuiz,
        response: { mode: "relation", labels: { e1: "結果", e2: "原因" } },
        expected: "CO2増加 → 気温上昇：結果 / 気温上昇 → 異常気象：原因",
      },
    ];

    for (const { name, question, response, expected } of cases) {
      mockedChat.mockReset();
      mockedChat.mockResolvedValue(JSON.stringify(feedback));
      const res = await postFeedback(validBody({ question, response }));
      expect(res.status, name).toBe(200);
      const messages = mockedChat.mock.calls[0][0] as {
        role: string;
        content: string;
      }[];
      expect(messages[1].content, name).toContain(
        `【利用者の解答】\n${expected}`,
      );
    }
  });

  it("不正な入力は400でAIを呼び出さない", async () => {
    const tooManyKeys = Object.fromEntries(
      Array.from({ length: 11 }, (_, i) => [`c${i}`, "fact"]),
    );
    const invalidBodies: unknown[] = [
      "{not json",
      "null",
      "[]",
      validBody({ sourceContext: undefined }),
      validBody({ sourceContext: null }),
      validBody({ sourceContext: 123 }),
      validBody({ sourceContext: "あ".repeat(1201) }),
      validBody({ question: null }),
      validBody({ question: {} }),
      validBody({ question: { ...choiceQuiz, extra: "x" } }),
      validBody({ question: { ...choiceQuiz, prompt: "" } }),
      validBody({ response: null }),
      validBody({ response: { mode: "order", order: ["i1", "i2", "i3"] } }),
      validBody({ response: { mode: "choice", optionId: "o1", extra: true } }),
      validBody({ response: { mode: "choice", optionId: "missing" } }),
      validBody({ response: { mode: "choice", optionId: "" } }),
      validBody({ response: { mode: "choice" } }),
      validBody({ response: { mode: "unknown" } }),
      validBody({
        question: classifyQuiz,
        response: { mode: "classify", assignments: tooManyKeys },
      }),
      validBody({
        question: orderQuiz,
        response: { mode: "order", order: ["i1", "i1", "i2"] },
      }),
    ];

    for (const body of invalidBodies) {
      const res = await postFeedback(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      const data = (await res.json()) as {
        message?: string;
        feedback?: unknown;
      };
      expect(data).toEqual({ message: UNKNOWN_MESSAGE });
      expect(data.feedback).toBeUndefined();
    }
    expect(mockedChat).not.toHaveBeenCalled();
  });

  it("sourceContext 1200字ちょうどは受け付ける", async () => {
    mockedChat.mockResolvedValue(JSON.stringify(feedback));
    const context = "あ".repeat(1200);

    const res = await postFeedback(validBody({ sourceContext: context }));

    expect(res.status).toBe(200);
    const messages = mockedChat.mock.calls[0][0] as {
      role: string;
      content: string;
    }[];
    expect(messages[1].content).toContain(context);
  });

  it("sourceContextが空でも200で文脈なしのプロンプトを生成する", async () => {
    mockedChat.mockResolvedValue(JSON.stringify(feedback));

    const res = await postFeedback(validBody({ sourceContext: "" }));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ feedback });
    const messages = mockedChat.mock.calls[0][0] as {
      role: string;
      content: string;
    }[];
    expect(messages[1].content).toContain("【記事文脈】");
    expect(messages[1].content).toContain("筆者の最も伝えたい主張はどれか。");
  });

  it("AI出力が不正でも修復再試行1回で正常なら200", async () => {
    const firstInvalid = JSON.stringify({ feedback });
    mockedChat
      .mockResolvedValueOnce(firstInvalid)
      .mockResolvedValueOnce(JSON.stringify(feedback));

    const res = await postFeedback(validBody());

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ feedback });
    expect(mockedChat).toHaveBeenCalledTimes(2);
    const secondMessages = mockedChat.mock.calls[1][0] as {
      role: string;
      content: string;
    }[];
    expect(secondMessages).toHaveLength(4);
    expect(secondMessages[2]).toEqual({ role: "assistant", content: firstInvalid });
    expect(secondMessages[3]).toEqual({
      role: "user",
      content: STAGE_RETRY_SUFFIX,
    });
  });

  it("AI出力が2回とも不正なら502でfeedbackを返さず、修復は1回だけ", async () => {
    mockedChat.mockResolvedValue("not json");

    const res = await postFeedback(validBody());

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ message: UNKNOWN_MESSAGE });
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("無料枠エラーは429で既存メッセージを返す", async () => {
    mockedChat.mockRejectedValue(new Error(FREE_EXHAUSTED_MESSAGE));

    const res = await postFeedback(validBody());

    expect(res.status).toBe(429);
    await expect(res.json()).resolves.toEqual({
      message: FREE_EXHAUSTED_MESSAGE,
    });
  });

  it("binding欠如は502でクラウドAI利用不可メッセージを返す", async () => {
    mockedChat.mockRejectedValue(
      new Error("Workers AI binding is not available"),
    );

    const res = await postFeedback(validBody());

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({
      message: CLOUD_DOWN_MESSAGE,
    });
  });

  it("Ollamaエラーは502で既存文言を返す", async () => {
    mockedChat.mockRejectedValueOnce(new OllamaChatError("DOWN", "down"));
    let res = await postFeedback(validBody());
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({
      message: "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。",
    });
    expect(OLLAMA_DOWN_MESSAGE).toBe(
      "Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。",
    );

    mockedChat.mockRejectedValueOnce(
      new OllamaChatError("NO_MODEL", "no model"),
    );
    res = await postFeedback(validBody());
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({
      message: "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。",
    });
    expect(NO_MODEL_MESSAGE).toBe(
      "AIモデルが見つかりません。Ollamaにモデルをインストールしてください。",
    );
  });

  it("その他のAIエラーは502でUNKNOWN_MESSAGEを返す", async () => {
    mockedChat.mockRejectedValue(new Error("boom"));

    const res = await postFeedback(validBody());

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ message: "確認できない" });
    expect(UNKNOWN_MESSAGE).toBe("確認できない");
  });
});
