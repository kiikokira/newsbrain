import { describe, it, expect } from "vitest";
import {
  ImpactsSchema,
  OutlookSchema,
  QuizSchema,
  TermSchema,
} from "../lib/schemas";

const validTerm = {
  term: "量的緩和",
  level: "初級",
  explanation: "【事実】中央銀行が国債などを買って市場にお金を流す政策である。",
};

const validImpacts = {
  impacts: [
    { viewpoint: "経済", content: "【事実】金利が下がり投資が促される。" },
    { viewpoint: "社会", content: "【背景】雇用への波及が期待される。" },
  ],
};

const validOutlook = {
  facts: ["【事実】記事に書かれた確定事項である。"],
  predictions: ["【推測】今後の展開の予測である。"],
};

const validQuiz = {
  questions: [
    {
      type: "choice",
      question: "記事の要点として正しいものはどれか。",
      choices: ["選択肢A", "選択肢B", "選択肢C"],
      answer: "選択肢A",
      explanation: "記事の要点に基づく解説である。",
    },
    {
      type: "truefalse",
      question: "記事は事実と断定している。",
      answer: "×",
      explanation: "推測であるため誤りという解説である。",
    },
    {
      type: "short",
      question: "記事の背景を一言で述べよ。",
      answer: "確認できない",
      explanation: "記事に根拠がない場合の解説である。",
    },
  ],
};

describe("analyze2 core", () => {
  it("accepts a valid term", () =>
    expect(TermSchema.safeParse(validTerm).success).toBe(true));
  it("rejects a term with bad level", () =>
    expect(
      TermSchema.safeParse({ ...validTerm, level: "達人" }).success,
    ).toBe(false));
  it("accepts valid impacts", () =>
    expect(ImpactsSchema.safeParse(validImpacts).success).toBe(true));
  it("rejects impacts with unknown viewpoint", () =>
    expect(
      ImpactsSchema.safeParse({
        impacts: [{ viewpoint: "宇宙", content: "x" }],
      }).success,
    ).toBe(false));
  it("accepts a valid outlook", () =>
    expect(OutlookSchema.safeParse(validOutlook).success).toBe(true));
  it("rejects an outlook without predictions", () =>
    expect(OutlookSchema.safeParse({ facts: ["a"] }).success).toBe(false));
  it("accepts a valid quiz", () =>
    expect(QuizSchema.safeParse(validQuiz).success).toBe(true));
  it("rejects an empty quiz", () =>
    expect(QuizSchema.safeParse({}).success).toBe(false));
  it("rejects a quiz missing a question type", () =>
    expect(
      QuizSchema.safeParse({ questions: [validQuiz.questions[0]] }).success,
    ).toBe(false));
});

describe("quiz type constraints", () => {
  const base = {
    question: "記事の要点として正しいものはどれか。",
    explanation: "記事の要点に基づく解説である。",
  };

  it("rejects choice answer not in choices", () =>
    expect(
      QuizSchema.safeParse({
        questions: [
          { ...base, type: "choice", choices: ["A", "B"], answer: "C" },
          { ...base, type: "truefalse", question: "Q2", answer: "○" },
          { ...base, type: "short", question: "Q3", answer: "確認できない" },
        ],
      }).success,
    ).toBe(false));

  it("rejects choice with fewer than 2 choices", () =>
    expect(
      QuizSchema.safeParse({
        questions: [
          { ...base, type: "choice", choices: ["A"], answer: "A" },
          { ...base, type: "truefalse", question: "Q2", answer: "×" },
          { ...base, type: "short", question: "Q3", answer: "確認できない" },
        ],
      }).success,
    ).toBe(false));

  it("rejects truefalse answer other than ○/×", () =>
    expect(
      QuizSchema.safeParse({
        questions: [
          { ...base, type: "choice", choices: ["A", "B"], answer: "A" },
          { ...base, type: "truefalse", question: "Q2", answer: "はい" },
          { ...base, type: "short", question: "Q3", answer: "確認できない" },
        ],
      }).success,
    ).toBe(false));

  it("rejects truefalse with choices", () =>
    expect(
      QuizSchema.safeParse({
        questions: [
          { ...base, type: "choice", choices: ["A", "B"], answer: "A" },
          { ...base, type: "truefalse", question: "Q2", answer: "○", choices: ["○", "×"] },
          { ...base, type: "short", question: "Q3", answer: "確認できない" },
        ],
      }).success,
    ).toBe(false));

  it("rejects short with choices", () =>
    expect(
      QuizSchema.safeParse({
        questions: [
          { ...base, type: "choice", choices: ["A", "B"], answer: "B" },
          { ...base, type: "truefalse", question: "Q2", answer: "×" },
          { ...base, type: "short", question: "Q3", answer: "答え", choices: ["答え"] },
        ],
      }).success,
    ).toBe(false));

  it("accepts choice answer equal to one of choices", () =>
    expect(
      QuizSchema.safeParse({
        questions: [
          { ...base, type: "choice", choices: ["A", "B"], answer: "B" },
          { ...base, type: "truefalse", question: "Q2", answer: "×" },
          { ...base, type: "short", question: "Q3", answer: "確認できない" },
        ],
      }).success,
    ).toBe(true));
});
