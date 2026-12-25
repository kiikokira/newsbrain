import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FEEDBACK_SOURCE_LIMIT,
  OBJECTIVE_FEEDBACK_ERROR_FALLBACK,
  buildFeedbackSourceContext,
  fetchObjectiveFeedback,
} from "../lib/objective-feedback-client";
import type {
  ObjectiveFeedback,
  ObjectiveQuiz,
  ObjectiveResponse,
} from "../lib/schemas";

const UNKNOWN_MESSAGE = "確認できない";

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

const feedback: ObjectiveFeedback = {
  headline: "選択肢の区別を確認",
  diagnosis: "「表面的なテーマ」を選びましたが、正解は「本質的な主張」です。",
  keyDistinction: "テーマと主張を区別する。",
  nextAction: "本文で筆者が繰り返す主張に注目する。",
  essayConnection: "小論文では主張を先に述べる。",
};

const response: ObjectiveResponse = { mode: "choice", optionId: "o1" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildFeedbackSourceContext", () => {
  it("summary・points・excerptを空行区切りで連結し、前後空白と空要素を除く", () => {
    expect(
      buildFeedbackSourceContext({
        summary: "  要約  ",
        points: [" 要点1 ", "   ", "要点2"],
        excerpt: [" 抜粋1 ", ""],
      }),
    ).toBe("要約\n\n要点1\n\n要点2\n\n抜粋1");
  });

  it("入力なし・空の場合は空文字を返す", () => {
    expect(buildFeedbackSourceContext(null)).toBe("");
    expect(buildFeedbackSourceContext(undefined)).toBe("");
    expect(buildFeedbackSourceContext({})).toBe("");
    expect(buildFeedbackSourceContext({ summary: "  " })).toBe("");
    expect(
      buildFeedbackSourceContext({ points: ["", "  "], excerpt: [] }),
    ).toBe("");
  });

  it("1200字を超える場合は1200字に切り詰める", () => {
    expect(FEEDBACK_SOURCE_LIMIT).toBe(1200);
    const long = "あ".repeat(1300);
    const result = buildFeedbackSourceContext({ summary: long });
    expect(result).toHaveLength(1200);
    expect(result).toBe(long.slice(0, 1200));
  });

  it("複数フィールドの合計が1200字を超えても切り詰める", () => {
    const summary = "あ".repeat(700);
    const points = ["い".repeat(700)];
    const excerpt = ["う".repeat(100)];
    const result = buildFeedbackSourceContext({ summary, points, excerpt });
    expect(result).toHaveLength(1200);
    expect(result).toBe(`${summary}\n\n${points[0]}\n\n${excerpt[0]}`.slice(0, 1200));
  });
});

describe("fetchObjectiveFeedback", () => {
  it("エラーフォールバック文言を定義する", () => {
    expect(OBJECTIVE_FEEDBACK_ERROR_FALLBACK).toBe(
      "個別フィードバックを取得できませんでした。上の解説で確認できます。",
    );
  });

  it("/api/analyze/objective-feedbackにPOSTし、検証済みfeedbackを返す", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ feedback }), { status: 200 }),
    );
    const controller = new AbortController();

    const result = await fetchObjectiveFeedback({
      sourceContext: "記事の文脈",
      question: choiceQuiz,
      response,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      signal: controller.signal,
    });

    expect(result).toEqual(feedback);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/analyze/objective-feedback");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(init.signal).toBe(controller.signal);
    expect(JSON.parse(String(init.body))).toEqual({
      sourceContext: "記事の文脈",
      question: choiceQuiz,
      response,
    });
  });

  it("fetchImpl未指定ならglobal fetchを使う", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ feedback }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchObjectiveFeedback({
      sourceContext: "",
      question: choiceQuiz,
      response,
    });

    expect(result).toEqual(feedback);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/analyze/objective-feedback");
  });

  it("HTTPエラー時はサーバーのmessageをErrorにして投げる", async () => {
    const message =
      "本日の無料枠を使い切りました。翌09:00(JST)以降に再試行してください。";
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ message }), { status: 429 }),
    );

    await expect(
      fetchObjectiveFeedback({
        sourceContext: "",
        question: choiceQuiz,
        response,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(message);
  });

  it("HTTPエラーでJSON不正・messageなしでもErrorを投げる", async () => {
    const invalidJson = vi.fn(
      async () => new Response("Bad Gateway", { status: 502 }),
    );
    await expect(
      fetchObjectiveFeedback({
        sourceContext: "",
        question: choiceQuiz,
        response,
        fetchImpl: invalidJson as unknown as typeof fetch,
      }),
    ).rejects.toThrow(UNKNOWN_MESSAGE);

    const blankMessage = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: "   " }), { status: 502 }),
    );
    await expect(
      fetchObjectiveFeedback({
        sourceContext: "",
        question: choiceQuiz,
        response,
        fetchImpl: blankMessage as unknown as typeof fetch,
      }),
    ).rejects.toThrow(UNKNOWN_MESSAGE);
  });

  it("OKでもJSON不正ならErrorを投げる", async () => {
    const fetchImpl = vi.fn(async () => new Response("not json", { status: 200 }));

    await expect(
      fetchObjectiveFeedback({
        sourceContext: "",
        question: choiceQuiz,
        response,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(UNKNOWN_MESSAGE);
  });

  it("OKでもスキーマ違反・feedback欠落・余分キーはErrorを投げる", async () => {
    const invalidPayloads: unknown[] = [
      {},
      { feedback: null },
      { feedback: { ...feedback, headline: "" } },
      { feedback: { ...feedback, extra: "x" } },
      feedback,
    ];
    for (const payload of invalidPayloads) {
      const fetchImpl = vi.fn(
        async () => new Response(JSON.stringify(payload), { status: 200 }),
      );
      await expect(
        fetchObjectiveFeedback({
          sourceContext: "",
          question: choiceQuiz,
          response,
          fetchImpl: fetchImpl as unknown as typeof fetch,
        }),
        JSON.stringify(payload),
      ).rejects.toThrow(UNKNOWN_MESSAGE);
    }
  });
});
