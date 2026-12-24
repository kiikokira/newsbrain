// tests/objective-generation.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  QUIZ_ESSAY_SYSTEM,
  QUIZ_OBJECTIVE_SYSTEM,
  QUIZ_PROMPT_VERSION,
  STAGE_RETRY_SUFFIX,
  buildQuizEssayMessages,
  buildQuizMessages,
} from "../lib/prompts";
import { ObjectiveQuizSetSchema, type ObjectiveQuiz } from "../lib/schemas";
import { clearQuizBankMemoryForTests } from "../lib/quiz-bank";
import { POST, UNKNOWN_MESSAGE } from "../app/api/analyze/quiz/route";

const mockedChat = vi.hoisted(() => vi.fn());

vi.mock("../lib/ai/routeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/ai/routeChat")>();
  return { ...actual, chatAndRecord: mockedChat };
});

type Draft = Record<string, any>;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const SOURCE = "記事本文。売上は1000億円、前年比20%だった。";

const choiceQuestion = (format = "key_point"): Draft => ({
  mode: "choice",
  format,
  prompt: "筆者の最も伝えたい主張はどれか。",
  material: "本文の補足。",
  options: [
    { id: "o1", text: "表面的なテーマ" },
    { id: "o2", text: "筆者の本質的な主張" },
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

const orderQuestion = (): Draft => ({
  mode: "order",
  format: "cause_order",
  prompt: "原因から結果まで正しい順に並べよ。",
  items: [
    { id: "i1", text: "原因" },
    { id: "i2", text: "発生過程" },
    { id: "i3", text: "結果" },
  ],
  answerOrder: ["i1", "i2", "i3"],
  explanation: {
    correct: "原因→発生過程→結果の順である。",
    pitfalls: ["結果を原因と取り違えない。"],
    essayTip: "因果の順序を追う。",
    background: "背景知識。",
  },
});

const matchQuestion = (): Draft => ({
  mode: "match",
  format: "perspectives",
  prompt: "立場と当てはまる考え方を対応させよ。",
  lefts: [
    { id: "l1", text: "政府" },
    { id: "l2", text: "企業" },
    { id: "l3", text: "住民" },
  ],
  rights: [
    { id: "r1", text: "規制で安全を確保したい" },
    { id: "r2", text: "収益と評判の両立を図りたい" },
    { id: "r3", text: "生活環境への影響が心配だ" },
  ],
  answer: { l1: "r1", l2: "r2", l3: "r3" },
  explanation: {
    correct: "各立場の関心に沿って対応する。",
    essayTip: "立場ごとの利害を整理する。",
    background: "背景知識。",
  },
});

const dataReadingQuestion = (): Draft => ({
  mode: "choice",
  format: "data_reading",
  prompt: "資料から確実に言えることはどれか。",
  material: "売上は1000億円、前年比20%だった。",
  options: [
    { id: "o1", text: "売上は1000億円だった。" },
    { id: "o2", text: "前年比20%で増加した。" },
    { id: "o3", text: "来年も20%増加する。" },
  ],
  answerId: "o1",
  explanation: {
    correct: "資料に売上1000億円と記載されている。",
    wrongChoices: [
      { optionId: "o2", reason: "前年比20%は増加率ではなく別の比較である。" },
      { optionId: "o3", reason: "来年の予測は資料にない。" },
    ],
    essayTip: "資料の記述と推測を区別する。",
    background: "背景知識。",
  },
});

const classifyQuestion = (): Draft => ({
  mode: "classify",
  format: "fact_opinion_inference",
  prompt: "各文を事実・意見・推測に分類せよ。",
  groups: [
    { id: "fact", label: "事実" },
    { id: "opinion", label: "意見" },
    { id: "inference", label: "推測" },
  ],
  items: [
    { id: "c1", text: "売上は1000億円だった。" },
    { id: "c2", text: "この政策は妥当だ。" },
    { id: "c3", text: "来年は拡大するだろう。" },
  ],
  answer: { c1: "fact", c2: "opinion", c3: "fact" },
  explanation: {
    correct: "客観的記述・筆者の評価・将来の見通しを区別する。",
    pitfalls: ["意見と推測を混同しない。"],
    essayTip: "事実と意見を分ける。",
    background: "背景知識。",
  },
});

const normalSet = (): { questions: Draft[] } => ({
  questions: [
    choiceQuestion("key_point"),
    orderQuestion(),
    matchQuestion(),
    dataReadingQuestion(),
    choiceQuestion("solution_compare"),
  ],
});

async function postQuiz(body: Record<string, unknown>): Promise<Response> {
  return POST(
    new Request("http://localhost/api/analyze/quiz", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  clearQuizBankMemoryForTests();
  mockedChat.mockReset();
});

describe("objective quiz prompt", () => {
  it("版・10形式・5問・数値禁止・解説項目・4択中心を指示する", () => {
    expect(QUIZ_PROMPT_VERSION).toBe("quiz-v4-objective");
    const messages = buildQuizMessages("記事の本文");
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(messages[0].content).toBe(QUIZ_OBJECTIVE_SYSTEM);
    expect(messages[1].content).toContain("記事の本文");

    const system = messages[0].content;
    for (const format of [
      "key_point",
      "cause_order",
      "root_cause",
      "perspectives",
      "data_reading",
      "claim_evidence",
      "solution_compare",
      "relation_sort",
      "summary_accuracy",
      "fact_opinion_inference",
    ]) {
      expect(system).toContain(format);
    }
    expect(system).toContain("5問");
    expect(system).toContain("data_reading");
    expect(system).toContain("記事にない数値");
    expect(system).toContain("4択");
    expect(system).toContain("暗記");
    for (const key of ["correct", "wrongChoices", "pitfalls", "essayTip", "background"]) {
      expect(system).toContain(key);
    }
    expect(system).toContain("重要論点");
    expect(system).toContain("原因");
    expect(system).toContain("多角的");
    expect(system).toContain("根拠");
    expect(system).toContain("解決策");
    expect(system).toContain("使われないグループがあってもよい");
  });

  it("旧essay用プロンプトは旧カード互換のため残る", () => {
    expect(QUIZ_ESSAY_SYSTEM).toContain("questions");
    const messages = buildQuizEssayMessages("記事");
    expect(messages[0].role).toBe("system");
  });
});

describe("POST /api/analyze/quiz objective generation", () => {
  it("5問JSONを1回で生成し、同じ本文の2回目はキャッシュから返す", async () => {
    mockedChat.mockResolvedValue(JSON.stringify(normalSet()));
    const first = await postQuiz({ text: SOURCE });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      questions: ObjectiveQuiz[];
      fromCache: boolean;
    };
    expect(firstBody.fromCache).toBe(false);
    expect(firstBody.questions).toHaveLength(5);
    expect(
      ObjectiveQuizSetSchema.safeParse({ questions: firstBody.questions }).success,
    ).toBe(true);
    expect(mockedChat).toHaveBeenCalledTimes(1);
    const [messages, opts] = mockedChat.mock.calls[0];
    expect(messages[0]).toEqual({ role: "system", content: QUIZ_OBJECTIVE_SYSTEM });
    expect(messages[1].content).toContain(SOURCE);
    expect(opts).toMatchObject({ maxTokens: 4096, kind: "quiz" });
    expect(typeof opts.model).toBe("string");

    const second = await postQuiz({ text: SOURCE });
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as {
      questions: ObjectiveQuiz[];
      fromCache: boolean;
    };
    expect(secondBody.fromCache).toBe(true);
    expect(secondBody.questions).toEqual(firstBody.questions);
    expect(mockedChat).toHaveBeenCalledTimes(1);
  });

  it("AIの既知の表記揺れ（wrongChoicesのtext・orderのitem本文）を正規化して1回で成功する", async () => {
    const drifted = clone(normalSet()) as { questions: Draft[] };
    for (const q of drifted.questions) {
      if (q.mode === "choice") {
        q.explanation.wrongChoices = q.explanation.wrongChoices.map(
          (w: Draft) => ({ optionId: w.optionId, text: w.reason }),
        );
      }
      if (q.mode === "order") {
        q.answerOrder = q.items.map((item: Draft) => item.text);
      }
    }
    mockedChat.mockResolvedValue(JSON.stringify(drifted));

    const res = await postQuiz({ text: SOURCE });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      questions: ObjectiveQuiz[];
      fromCache: boolean;
    };
    expect(body.fromCache).toBe(false);
    expect(body.questions).toHaveLength(5);
    expect(
      ObjectiveQuizSetSchema.safeParse({ questions: body.questions }).success,
    ).toBe(true);
    expect(mockedChat).toHaveBeenCalledTimes(1);
    const keyPoint = body.questions.find((q) => q.format === "key_point");
    expect(keyPoint?.mode).toBe("choice");
    if (keyPoint?.mode === "choice") {
      expect(keyPoint.explanation.wrongChoices).toEqual([
        { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
        { optionId: "o3", reason: "本文に根拠がない。" },
      ]);
    }
    const order = body.questions.find((q) => q.mode === "order");
    expect(order?.mode).toBe("order");
    if (order?.mode === "order") {
      expect(order.answerOrder).toEqual(["i1", "i2", "i3"]);
    }
  });

  it("AIのorder数値インデックスとwrongChoicesマップを正規化して1回で成功する", async () => {
    const drifted = clone(normalSet()) as { questions: Draft[] };
    for (const q of drifted.questions) {
      if (q.mode === "choice") {
        q.explanation.wrongChoices = Object.fromEntries(
          q.explanation.wrongChoices.map((w: Draft) => [w.optionId, w.reason]),
        );
      }
      if (q.mode === "order") {
        q.answerOrder = [2, 3, 1];
      }
    }
    mockedChat.mockResolvedValue(JSON.stringify(drifted));

    const res = await postQuiz({ text: SOURCE });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      questions: ObjectiveQuiz[];
      fromCache: boolean;
    };
    expect(body.fromCache).toBe(false);
    expect(body.questions).toHaveLength(5);
    expect(
      ObjectiveQuizSetSchema.safeParse({ questions: body.questions }).success,
    ).toBe(true);
    expect(mockedChat).toHaveBeenCalledTimes(1);
    const order = body.questions.find((q) => q.mode === "order");
    expect(order?.mode).toBe("order");
    if (order?.mode === "order") {
      expect(order.answerOrder).toEqual(["i2", "i3", "i1"]);
    }
  });

  it("classifyの未使用groupと余分な別形式名キーとwrongChoicesのtextを正規化して1回で成功する", async () => {
    const drifted = clone(normalSet()) as { questions: Draft[] };
    const classify = classifyQuestion();
    classify.solution_compare = "stray-value";
    drifted.questions[2] = classify;
    for (const q of drifted.questions) {
      if (q.mode === "choice") {
        q.explanation.wrongChoices = q.explanation.wrongChoices.map(
          (w: Draft) => ({ optionId: w.optionId, text: w.reason }),
        );
      }
    }
    mockedChat.mockResolvedValue(JSON.stringify(drifted));

    const res = await postQuiz({ text: SOURCE });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      questions: ObjectiveQuiz[];
      fromCache: boolean;
    };
    expect(body.fromCache).toBe(false);
    expect(body.questions).toHaveLength(5);
    expect(
      ObjectiveQuizSetSchema.safeParse({ questions: body.questions }).success,
    ).toBe(true);
    expect(mockedChat).toHaveBeenCalledTimes(1);
    const classifyOut = body.questions.find((q) => q.mode === "classify");
    expect(classifyOut?.mode).toBe("classify");
    expect(classifyOut).not.toHaveProperty("solution_compare");
    if (classifyOut?.mode === "classify") {
      expect(classifyOut.answer).toEqual({ c1: "fact", c2: "opinion", c3: "fact" });
    }
    const keyPoint = body.questions.find((q) => q.format === "key_point");
    expect(keyPoint?.mode).toBe("choice");
    if (keyPoint?.mode === "choice") {
      expect(keyPoint.explanation.wrongChoices).toEqual([
        { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
        { optionId: "o3", reason: "本文に根拠がない。" },
      ]);
    }
  });

  it("wrongChoicesの未知キーは正規化で消さず修復再試行の後502で拒否する", async () => {
    const broken = clone(normalSet()) as { questions: Draft[] };
    const choice = broken.questions.find((q) => q.mode === "choice");
    expect(choice).toBeDefined();
    if (choice) {
      choice.explanation.wrongChoices[0] = {
        ...choice.explanation.wrongChoices[0],
        text: choice.explanation.wrongChoices[0].reason,
        unexpected: "x",
      };
      delete choice.explanation.wrongChoices[0].reason;
    }
    mockedChat.mockResolvedValue(JSON.stringify(broken));

    const res = await postQuiz({ text: SOURCE });

    expect(res.status).toBe(502);
    const body = (await res.json()) as { message?: string; questions?: unknown };
    expect(body.questions).toBeUndefined();
    expect(body.message).toBe(UNKNOWN_MESSAGE);
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("ソースは本文の先頭4000字に制限する", async () => {
    mockedChat.mockResolvedValue(JSON.stringify(normalSet()));
    const longText = SOURCE + "あ".repeat(4000) + "末尾は含めない";
    const res = await postQuiz({ text: longText });
    expect(res.status).toBe(200);
    const [messages] = mockedChat.mock.calls[0];
    expect(messages[1].content).toContain(SOURCE);
    expect(messages[1].content).not.toContain("末尾は含めない");
  });

  it("JSON不正の1回目は修復指示付きで再試行し、2回目が正常なら成功する", async () => {
    mockedChat
      .mockResolvedValueOnce("これはJSONではない")
      .mockResolvedValueOnce(JSON.stringify(normalSet()));
    const res = await postQuiz({ text: SOURCE });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      questions: ObjectiveQuiz[];
      fromCache: boolean;
    };
    expect(body.questions).toHaveLength(5);
    expect(body.fromCache).toBe(false);
    expect(mockedChat).toHaveBeenCalledTimes(2);
    const retryMessages = mockedChat.mock.calls[1][0] as {
      role: string;
      content: string;
    }[];
    expect(retryMessages[retryMessages.length - 1]).toEqual({
      role: "user",
      content: STAGE_RETRY_SUFFIX,
    });
    expect(
      retryMessages.some(
        (m) => m.role === "assistant" && m.content === "これはJSONではない",
      ),
    ).toBe(true);
  });

  it("スキーマ不一致の1回目も修復再試行し、2回目が正常なら成功する", async () => {
    const broken = normalSet();
    broken.questions = broken.questions.slice(0, 4);
    mockedChat
      .mockResolvedValueOnce(JSON.stringify(broken))
      .mockResolvedValueOnce(JSON.stringify(normalSet()));
    const res = await postQuiz({ text: SOURCE });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { questions: unknown[] };
    expect(body.questions).toHaveLength(5);
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("2回とも不正なら502でquestionsを返さない", async () => {
    mockedChat
      .mockResolvedValueOnce("not json")
      .mockResolvedValueOnce(
        JSON.stringify({ questions: normalSet().questions.slice(0, 4) }),
      );
    const res = await postQuiz({ text: SOURCE });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { message?: string; questions?: unknown };
    expect(body.questions).toBeUndefined();
    expect(body.message).toBe(UNKNOWN_MESSAGE);
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("data_readingにソース外の数値があれば修復再試行し、2回目が正しければ成功する", async () => {
    const bad = clone(normalSet()) as { questions: Draft[] };
    const dataQ = bad.questions.find((q) => q.format === "data_reading");
    expect(dataQ).toBeDefined();
    if (dataQ) dataQ.prompt = "売上は9999億円だった。";
    mockedChat
      .mockResolvedValueOnce(JSON.stringify(bad))
      .mockResolvedValueOnce(JSON.stringify(normalSet()));
    const res = await postQuiz({ text: SOURCE });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { questions: unknown[] };
    expect(body.questions).toHaveLength(5);
    expect(mockedChat).toHaveBeenCalledTimes(2);
    const retryMessages = mockedChat.mock.calls[1][0] as {
      role: string;
      content: string;
    }[];
    expect(retryMessages[retryMessages.length - 1].content).toContain(
      STAGE_RETRY_SUFFIX,
    );
  });

  it("旧essay形式だけの応答は拒否する", async () => {
    const essay = {
      questions: [
        {
          kind: "discovery",
          question: "Q1",
          axes: ["essence", "logic", "evidence"],
          rubricHints: { essence: "h", logic: "h", evidence: "h" },
        },
        {
          kind: "analysis",
          question: "Q2",
          axes: ["essence", "multi", "evidence"],
          rubricHints: { essence: "h", multi: "h", evidence: "h" },
        },
        {
          kind: "proposal",
          question: "Q3",
          axes: ["essence", "logic", "evidence", "solution"],
          rubricHints: { essence: "h", logic: "h", evidence: "h", solution: "h" },
        },
      ],
    };
    mockedChat.mockResolvedValue(JSON.stringify(essay));
    const res = await postQuiz({ text: SOURCE });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { message?: string; questions?: unknown };
    expect(body.questions).toBeUndefined();
    expect(body.message).toBe(UNKNOWN_MESSAGE);
    expect(mockedChat).toHaveBeenCalledTimes(2);
  });

  it("空の本文・有料モデル・ローカル以外のbaseUrlを400で拒否しAIを呼ばない", async () => {
    const empty = await postQuiz({ text: "   " });
    expect(empty.status).toBe(400);
    const paid = await postQuiz({ text: SOURCE, model: "gpt-5" });
    expect(paid.status).toBe(400);
    const badUrl = await postQuiz({
      text: SOURCE,
      baseUrl: "http://example.com",
    });
    expect(badUrl.status).toBe(400);
    expect(mockedChat).not.toHaveBeenCalled();
  });
});
