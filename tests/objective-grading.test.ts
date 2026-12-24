import { describe, expect, it } from "vitest";
import type { ObjectiveQuiz } from "../lib/schemas";
import {
  formatCorrectAnswer,
  gradeObjectiveAnswer,
  isObjectiveResponseComplete,
  type ObjectiveResponse,
} from "../lib/objective-grading";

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
    {
      id: "e1",
      from: "n1",
      to: "n2",
      options: ["原因", "結果"],
      answer: "原因",
    },
    {
      id: "e2",
      from: "n2",
      to: "n3",
      options: ["原因", "結果"],
      answer: "原因",
    },
  ],
  explanation: {
    correct: "CO2増加が気温上昇を引き起こし、異常気象を増やす。",
    essayTip: "因果の連鎖を図で表す。",
    background: "背景知識。",
  },
};

const correctResponses: Array<[ObjectiveQuiz, ObjectiveResponse]> = [
  [choiceQuiz, { mode: "choice", optionId: "o2" }],
  [orderQuiz, { mode: "order", order: ["i1", "i2", "i3"] }],
  [
    classifyQuiz,
    { mode: "classify", assignments: { c1: "fact", c2: "opinion", c3: "inference" } },
  ],
  [matchQuiz, { mode: "match", pairs: { l1: "r1", l2: "r2", l3: "r3" } }],
  [relationQuiz, { mode: "relation", labels: { e1: "原因", e2: "原因" } }],
];

describe("formatCorrectAnswer", () => {
  it("choiceは正解選択肢の本文を返す", () => {
    expect(formatCorrectAnswer(choiceQuiz)).toBe("本質的な主張");
  });

  it("orderは項目本文を矢印で連結する", () => {
    expect(formatCorrectAnswer(orderQuiz)).toBe("原因 → 発生 → 結果");
  });

  it("classifyは項目：分類をスラッシュで連結する", () => {
    expect(formatCorrectAnswer(classifyQuiz)).toBe(
      "事実文：事実 / 意見文：意見 / 推測文：推測",
    );
  });

  it("matchは左：右をスラッシュで連結する", () => {
    expect(formatCorrectAnswer(matchQuiz)).toBe(
      "政府：規制したい / 企業：両立したい / 住民：心配だ",
    );
  });

  it("relationはノードA → ノードB：ラベルをスラッシュで連結する", () => {
    expect(formatCorrectAnswer(relationQuiz)).toBe(
      "CO2増加 → 気温上昇：原因 / 気温上昇 → 異常気象：原因",
    );
  });
});

describe("gradeObjectiveAnswer", () => {
  it("全モードで完全一致の回答を正解にする", () => {
    for (const [quiz, response] of correctResponses) {
      expect(gradeObjectiveAnswer(quiz, response)).toEqual({
        correct: true,
        correctAnswer: formatCorrectAnswer(quiz),
      });
    }
  });

  it("全モードで不正解の回答を不正解にし、正解表示は返す", () => {
    const wrongCases: Array<[ObjectiveQuiz, ObjectiveResponse]> = [
      [choiceQuiz, { mode: "choice", optionId: "o1" }],
      [orderQuiz, { mode: "order", order: ["i2", "i1", "i3"] }],
      [
        classifyQuiz,
        { mode: "classify", assignments: { c1: "opinion", c2: "fact", c3: "inference" } },
      ],
      [matchQuiz, { mode: "match", pairs: { l1: "r2", l2: "r1", l3: "r3" } }],
      [relationQuiz, { mode: "relation", labels: { e1: "結果", e2: "原因" } }],
    ];
    for (const [quiz, response] of wrongCases) {
      expect(gradeObjectiveAnswer(quiz, response)).toEqual({
        correct: false,
        correctAnswer: formatCorrectAnswer(quiz),
      });
    }
  });

  it("未回答（null）と不完全な回答を不正解にする", () => {
    for (const [quiz] of correctResponses) {
      expect(gradeObjectiveAnswer(quiz, null)).toEqual({
        correct: false,
        correctAnswer: formatCorrectAnswer(quiz),
      });
    }
    const incompleteCases: Array<[ObjectiveQuiz, ObjectiveResponse]> = [
      [orderQuiz, { mode: "order", order: ["i1", "i2"] }],
      [orderQuiz, { mode: "order", order: [] }],
      [classifyQuiz, { mode: "classify", assignments: { c1: "fact", c2: "opinion" } }],
      [matchQuiz, { mode: "match", pairs: { l1: "r1", l2: "r2" } }],
      [relationQuiz, { mode: "relation", labels: { e1: "原因" } }],
    ];
    for (const [quiz, response] of incompleteCases) {
      expect(gradeObjectiveAnswer(quiz, response).correct).toBe(false);
    }
  });

  it("モード不一致の回答を不正解にする", () => {
    expect(
      gradeObjectiveAnswer(choiceQuiz, { mode: "order", order: ["o2"] }).correct,
    ).toBe(false);
    expect(
      gradeObjectiveAnswer(orderQuiz, { mode: "choice", optionId: "i1" }).correct,
    ).toBe(false);
    expect(
      gradeObjectiveAnswer(relationQuiz, {
        mode: "match",
        pairs: { e1: "原因", e2: "原因" },
      }).correct,
    ).toBe(false);
  });
});

describe("isObjectiveResponseComplete", () => {
  it("全モードで正しい回答を完全と判定する", () => {
    for (const [quiz, response] of correctResponses) {
      expect(isObjectiveResponseComplete(quiz, response)).toBe(true);
    }
  });

  it("未回答・モード不一致を不完全と判定する", () => {
    for (const [quiz] of correctResponses) {
      expect(isObjectiveResponseComplete(quiz, null)).toBe(false);
    }
    expect(
      isObjectiveResponseComplete(choiceQuiz, { mode: "order", order: ["o2"] }),
    ).toBe(false);
  });

  it("choiceの無効な選択肢IDを不完全と判定する", () => {
    expect(
      isObjectiveResponseComplete(choiceQuiz, { mode: "choice", optionId: "o9" }),
    ).toBe(false);
    expect(
      isObjectiveResponseComplete(choiceQuiz, { mode: "choice", optionId: "" }),
    ).toBe(false);
  });

  it("orderの欠落・重複・未知IDを不完全と判定する", () => {
    for (const order of [
      [],
      ["i1", "i2"],
      ["i1", "i1", "i2"],
      ["i1", "i2", "iX"],
      ["i1", "i2", "i3", "i4"],
    ]) {
      expect(
        isObjectiveResponseComplete(orderQuiz, { mode: "order", order }),
      ).toBe(false);
    }
    expect(
      isObjectiveResponseComplete(orderQuiz, {
        mode: "order",
        order: ["i2", "i3", "i1"],
      }),
    ).toBe(true);
  });

  it("classifyの欠落・余分・無効な分類を不完全と判定する", () => {
    const invalid: Record<string, string>[] = [
      {},
      { c1: "fact", c2: "opinion" },
      { c1: "fact", c2: "opinion", c3: "fact", c4: "fact" },
      { c1: "fact", c2: "opinion", c3: "unknown" },
      { c1: "fact", c2: "opinion", c3: "" },
    ];
    for (const assignments of invalid) {
      expect(
        isObjectiveResponseComplete(classifyQuiz, { mode: "classify", assignments }),
      ).toBe(false);
    }
    expect(
      isObjectiveResponseComplete(classifyQuiz, {
        mode: "classify",
        assignments: { c1: "opinion", c2: "fact", c3: "fact" },
      }),
    ).toBe(true);
  });

  it("matchの欠落・余分・重複・未知IDを不完全と判定する", () => {
    const invalid: Record<string, string>[] = [
      {},
      { l1: "r1", l2: "r2" },
      { l1: "r1", l2: "r2", l3: "r3", l4: "r1" },
      { l1: "r1", l2: "r2", l3: "rX" },
      { l1: "r1", l2: "r2", l3: "r1" },
    ];
    for (const pairs of invalid) {
      expect(isObjectiveResponseComplete(matchQuiz, { mode: "match", pairs })).toBe(
        false,
      );
    }
    expect(
      isObjectiveResponseComplete(matchQuiz, {
        mode: "match",
        pairs: { l1: "r2", l2: "r1", l3: "r3" },
      }),
    ).toBe(true);
  });

  it("relationの欠落・余分・options外ラベルを不完全と判定する", () => {
    const invalid: Record<string, string>[] = [
      {},
      { e1: "原因" },
      { e1: "原因", e2: "原因", e3: "原因" },
      { e1: "対立", e2: "原因" },
      { e1: "", e2: "原因" },
    ];
    for (const labels of invalid) {
      expect(
        isObjectiveResponseComplete(relationQuiz, { mode: "relation", labels }),
      ).toBe(false);
    }
    expect(
      isObjectiveResponseComplete(relationQuiz, {
        mode: "relation",
        labels: { e1: "結果", e2: "結果" },
      }),
    ).toBe(true);
  });
});
