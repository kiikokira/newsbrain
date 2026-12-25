import { describe, expect, it } from "vitest";
import type { ObjectiveQuiz } from "../lib/schemas";
import {
  ObjectiveFeedbackSchema,
  ObjectiveResponseSchema,
  QuizAuditResultSchema,
} from "../lib/schemas";
import { formatObjectiveResponse } from "../lib/objective-grading";
import {
  OBJECTIVE_FEEDBACK_PROMPT_VERSION,
  OBJECTIVE_FEEDBACK_SYSTEM,
  QUIZ_AUDIT_PROMPT_VERSION,
  QUIZ_AUDIT_SYSTEM,
  QUIZ_REVISE_PROMPT_VERSION,
  QUIZ_REVISE_SYSTEM,
  buildObjectiveFeedbackMessages,
  buildQuizAuditMessages,
  buildQuizReviseMessages,
} from "../lib/prompts";
import type { QuizAuditIssue } from "../lib/schemas";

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

describe("ObjectiveResponseSchema", () => {
  it("5モードの正常形を通す", () => {
    const valid = [
      { mode: "choice", optionId: "o1" },
      { mode: "order", order: ["i1", "i2", "i3"] },
      { mode: "classify", assignments: { c1: "fact", c2: "opinion" } },
      { mode: "match", pairs: { l1: "r1", l2: "r2" } },
      { mode: "relation", labels: { e1: "原因", e2: "結果" } },
    ];
    for (const value of valid) {
      expect(ObjectiveResponseSchema.safeParse(value).success, JSON.stringify(value)).toBe(true);
    }
  });

  it("mode不一致・未知mode・空ID・過大IDを拒否する", () => {
    const invalid = [
      { mode: "choice" },
      { mode: "choice", optionId: "" },
      { mode: "choice", optionId: "x".repeat(21) },
      { mode: "order", order: [""] },
      { mode: "order", order: ["x".repeat(21)] },
      { mode: "classify", assignments: { c1: "" } },
      { mode: "match", pairs: { "": "r1" } },
      { mode: "relation", labels: { e1: "x".repeat(21) } },
      { mode: "unknown" },
      { mode: "order", optionId: "o1" },
    ];
    for (const value of invalid) {
      expect(ObjectiveResponseSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });

  it("過大配列・余分キー・不正なrecord値・キー数超過を拒否する", () => {
    const tooManyKeys = (prefix: string) =>
      Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`${prefix}${i}`, "value"]));
    const invalid = [
      { mode: "order", order: Array.from({ length: 11 }, (_, i) => `i${i}`) },
      { mode: "choice", optionId: "o1", extra: true },
      { mode: "classify", assignments: { c1: "fact" }, extra: true },
      { mode: "classify", assignments: { c1: 123 } },
      { mode: "match", pairs: { l1: null } },
      { mode: "relation", labels: { e1: "   " } },
      { mode: "classify", assignments: tooManyKeys("c") },
      { mode: "match", pairs: tooManyKeys("l") },
      { mode: "relation", labels: tooManyKeys("e") },
    ];
    for (const value of invalid) {
      expect(ObjectiveResponseSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });
});

describe("QuizAuditResultSchema", () => {
  const issue = (overrides: Record<string, unknown> = {}) => ({
    questionIndex: 0,
    severity: "critical",
    code: "wrong_answer",
    reason: "正解が誤っている。",
    ...overrides,
  });

  it("整合する正常形を通す", () => {
    expect(
      QuizAuditResultSchema.safeParse({ approved: true, issues: [] }).success,
    ).toBe(true);
    expect(
      QuizAuditResultSchema.safeParse({
        approved: true,
        issues: [issue({ severity: "minor", code: "quality" })],
      }).success,
    ).toBe(true);
    expect(
      QuizAuditResultSchema.safeParse({
        approved: false,
        issues: [issue()],
      }).success,
    ).toBe(true);
  });

  it("approvedとcriticalの不整合を拒否する", () => {
    expect(
      QuizAuditResultSchema.safeParse({
        approved: true,
        issues: [issue()],
      }).success,
    ).toBe(false);
    expect(
      QuizAuditResultSchema.safeParse({ approved: false, issues: [] }).success,
    ).toBe(false);
    expect(
      QuizAuditResultSchema.safeParse({
        approved: false,
        issues: [issue({ severity: "minor" })],
      }).success,
    ).toBe(false);
  });

  it("範囲外questionIndex・未知severity/code・reason 201字を拒否する", () => {
    const invalid = [
      { approved: false, issues: [issue({ questionIndex: -1 })] },
      { approved: false, issues: [issue({ questionIndex: 5 })] },
      { approved: false, issues: [issue({ questionIndex: 1.5 })] },
      { approved: false, issues: [issue({ severity: "major" })] },
      { approved: false, issues: [issue({ code: "typo" })] },
      { approved: false, issues: [issue({ reason: "あ".repeat(201) })] },
      { approved: false, issues: [issue({ reason: "" })] },
      {
        approved: false,
        issues: Array.from({ length: 21 }, () => issue()),
      },
    ];
    for (const value of invalid) {
      expect(QuizAuditResultSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe("ObjectiveFeedbackSchema", () => {
  const valid = {
    headline: "ここが惜しい",
    diagnosis: "あなたは選択肢1を選びましたが、正解は2です。",
    keyDistinction: "テーマと主張を区別する。",
    nextAction: "主張を示す表現に注目する。",
    essayConnection: "小論文では主張を先に述べる。",
  };

  it("正常な5フィールドを通す", () => {
    expect(ObjectiveFeedbackSchema.safeParse(valid).success).toBe(true);
  });

  it("各上限超過・空文字・余分キー・欠落を拒否する", () => {
    const limits: Array<[keyof typeof valid, number]> = [
      ["headline", 60],
      ["diagnosis", 240],
      ["keyDistinction", 160],
      ["nextAction", 160],
      ["essayConnection", 160],
    ];
    const invalid: unknown[] = [{ ...valid, extra: "x" }];
    for (const [field, max] of limits) {
      invalid.push({ ...valid, [field]: "あ".repeat(max + 1) });
      invalid.push({ ...valid, [field]: "   " });
      const missing: Record<string, string> = { ...valid };
      delete missing[field];
      invalid.push(missing);
    }
    for (const value of invalid) {
      expect(ObjectiveFeedbackSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });
});

describe("formatObjectiveResponse", () => {
  it("5モードそれぞれで利用者の解答を表示用文字列にする", () => {
    expect(
      formatObjectiveResponse(choiceQuiz, { mode: "choice", optionId: "o1" }),
    ).toBe("表面的なテーマ");
    expect(
      formatObjectiveResponse(orderQuiz, {
        mode: "order",
        order: ["i2", "i1", "i3"],
      }),
    ).toBe("発生 → 原因 → 結果");
    expect(
      formatObjectiveResponse(classifyQuiz, {
        mode: "classify",
        assignments: { c1: "opinion", c2: "fact", c3: "inference" },
      }),
    ).toBe("事実文：意見 / 意見文：事実 / 推測文：推測");
    expect(
      formatObjectiveResponse(matchQuiz, {
        mode: "match",
        pairs: { l1: "r2", l2: "r1", l3: "r3" },
      }),
    ).toBe("政府：両立したい / 企業：規制したい / 住民：心配だ");
    expect(
      formatObjectiveResponse(relationQuiz, {
        mode: "relation",
        labels: { e1: "結果", e2: "原因" },
      }),
    ).toBe("CO2増加 → 気温上昇：結果 / 気温上昇 → 異常気象：原因");
  });

  it("部分的な順序でも表示できる", () => {
    expect(
      formatObjectiveResponse(orderQuiz, { mode: "order", order: ["i3", "i1"] }),
    ).toBe("結果 → 原因");
  });

  it("null・undefined・モード不一致は空文字を返す", () => {
    expect(formatObjectiveResponse(choiceQuiz, null)).toBe("");
    expect(formatObjectiveResponse(choiceQuiz, undefined)).toBe("");
    expect(
      formatObjectiveResponse(orderQuiz, { mode: "choice", optionId: "i1" }),
    ).toBe("");
    expect(
      formatObjectiveResponse(relationQuiz, {
        mode: "match",
        pairs: { e1: "原因", e2: "原因" },
      }),
    ).toBe("");
  });

  it("relationの不正ラベルはそのまま表示する", () => {
    expect(
      formatObjectiveResponse(relationQuiz, {
        mode: "relation",
        labels: { e1: "独自ラベル", e2: "原因" },
      }),
    ).toBe("CO2増加 → 気温上昇：独自ラベル / 気温上昇 → 異常気象：原因");
  });
});

const SOURCE = "記事本文: 政府は新しい政策を発表した。売上は1000億円だった。";
const QUESTIONS = [choiceQuiz, orderQuiz, classifyQuiz, matchQuiz, relationQuiz];
const criticalIssues: QuizAuditIssue[] = [
  {
    questionIndex: 0,
    severity: "critical",
    code: "wrong_answer",
    reason: "選択肢o2ではなくo1が正解である。",
  },
];

describe("prompt constants and builders", () => {
  it("プロンプト版を定義する", () => {
    expect(QUIZ_AUDIT_PROMPT_VERSION).toBe("quiz-audit-v1");
    expect(QUIZ_REVISE_PROMPT_VERSION).toBe("quiz-revise-v1");
    expect(OBJECTIVE_FEEDBACK_PROMPT_VERSION).toBe("feedback-v1");
  });

  it("監査プロンプトはBASE_RULES・定義・整合性・判定のみを指示し、元問題JSONと記事を含む", () => {
    expect(QUIZ_AUDIT_SYSTEM).toContain("確認できない");
    expect(QUIZ_AUDIT_SYSTEM).toContain("critical");
    expect(QUIZ_AUDIT_SYSTEM).toContain("minor");
    expect(QUIZ_AUDIT_SYSTEM).toContain("approved");
    expect(QUIZ_AUDIT_SYSTEM).toContain("正解");
    expect(QUIZ_AUDIT_SYSTEM).toContain("書き換え");

    const messages = buildQuizAuditMessages({ source: SOURCE, questions: QUESTIONS });
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(messages[0].content).toBe(QUIZ_AUDIT_SYSTEM);
    expect(messages[1].content).toContain(SOURCE);
    for (const question of QUESTIONS) {
      expect(messages[1].content).toContain(question.prompt);
    }
    expect(messages[1].content).toContain('"answerId"');
  });

  it("修正プロンプトは元問題・critical指摘・5問全体の返却を含む", () => {
    expect(QUIZ_REVISE_SYSTEM).toContain("確認できない");
    expect(QUIZ_REVISE_SYSTEM).toContain("5問");
    expect(QUIZ_REVISE_SYSTEM).toContain("全体");

    const messages = buildQuizReviseMessages({
      source: SOURCE,
      questions: QUESTIONS,
      issues: criticalIssues,
    });
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(messages[0].content).toBe(QUIZ_REVISE_SYSTEM);
    expect(messages[1].content).toContain(SOURCE);
    for (const question of QUESTIONS) {
      expect(messages[1].content).toContain(question.prompt);
    }
    expect(messages[1].content).toContain("選択肢o2ではなくo1が正解である。");
    expect(messages[1].content).toContain("wrong_answer");
  });

  it("フィードバックプロンプトは文脈・問題・解答・正誤・正解と制約を含む", () => {
    expect(OBJECTIVE_FEEDBACK_SYSTEM).toContain("確認できない");
    expect(OBJECTIVE_FEEDBACK_SYSTEM).toContain("正解");
    expect(OBJECTIVE_FEEDBACK_SYSTEM).toContain("記事外");
    expect(OBJECTIVE_FEEDBACK_SYSTEM).toContain("headline");
    expect(OBJECTIVE_FEEDBACK_SYSTEM).toContain("diagnosis");
    expect(OBJECTIVE_FEEDBACK_SYSTEM).toContain("keyDistinction");
    expect(OBJECTIVE_FEEDBACK_SYSTEM).toContain("nextAction");
    expect(OBJECTIVE_FEEDBACK_SYSTEM).toContain("essayConnection");

    const messages = buildObjectiveFeedbackMessages({
      sourceContext: "記事の要約と要点。",
      question: choiceQuiz,
      responseText: "表面的なテーマ",
      correct: false,
      correctAnswer: "本質的な主張",
    });
    expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect(messages[0].content).toBe(OBJECTIVE_FEEDBACK_SYSTEM);
    const user = messages[1].content;
    expect(user).toContain("記事の要約と要点。");
    expect(user).toContain(choiceQuiz.prompt);
    expect(user).toContain("表面的なテーマ");
    expect(user).toContain("本質的な主張");
    expect(user).toContain("不正解");
  });
});
