import { describe, expect, it } from "vitest";
import { GradeEssayDraftSchema, GradeEssaySchema } from "../lib/schemas";
import { isPassingEssay, maxOf, shouldHold, totalOf } from "../lib/essay";
import {
  buildGradeEssayDraftMessages,
  buildGradeEssaySynthMessages,
  GRADE_ESSAY_PROMPT_VERSION,
} from "../lib/prompts";

describe("grade essay contract", () => {
  it("合計・満点・合否と保留判定", () => {
    expect(totalOf([{ score: 3 }, { score: 2 }, { score: 2 }])).toBe(7);
    expect(maxOf(["a", "b", "c"])).toBe(12);
    expect(isPassingEssay(8, 12)).toBe(true);
    expect(isPassingEssay(5, 12)).toBe(false);
    expect(shouldHold([3, 3], [3, 1])).toBe(true);
    expect(shouldHold([3, 3], [3, 2])).toBe(false);
  });
  it("draft/synth schema", () => {
    const d = {
      axisScores: [{ axis: "essence", score: 3, reason: "主張と根拠が対応" }],
      hallucinationFlags: [],
      articleUse: "あり" as const,
    };
    expect(GradeEssayDraftSchema.safeParse(d).success).toBe(true);
    const s = {
      axisScores: [{ axis: "essence", score: 3, reason: "主張と根拠が対応" }],
      total: 3,
      max: 4,
      strengths: "本質を捉えている",
      improvements: "根拠の具体性が足りない",
      howToImprove: "記事の数値を引用して裏付ける",
      deeper: "反対側の視点も検討する",
      improvedExample: "改善後の回答例",
      confidence: "high" as const,
      hold: false,
    };
    expect(GradeEssaySchema.safeParse(s).success).toBe(true);
  });
  it("regression: 不正値は拒否する", () => {
    const base = {
      axisScores: [{ axis: "essence", score: 3, reason: "主張と根拠が対応" }],
      hallucinationFlags: [],
      articleUse: "あり" as const,
    };
    // score 5（0-4範囲外）
    expect(
      GradeEssayDraftSchema.safeParse({
        ...base,
        axisScores: [{ axis: "essence", score: 5, reason: "x" }],
      }).success,
    ).toBe(false);
    // reason空
    expect(
      GradeEssayDraftSchema.safeParse({
        ...base,
        axisScores: [{ axis: "essence", score: 3, reason: "" }],
      }).success,
    ).toBe(false);
    // hallucinationFlags 6件
    expect(
      GradeEssayDraftSchema.safeParse({
        ...base,
        hallucinationFlags: ["a", "b", "c", "d", "e", "f"],
      }).success,
    ).toBe(false);
    const synthBase = {
      axisScores: [{ axis: "essence", score: 3, reason: "主張と根拠が対応" }],
      total: 3,
      max: 4,
      strengths: "良い点",
      improvements: "改善点",
      howToImprove: "改善方法",
      deeper: "深掘り",
      improvedExample: "参考例",
      confidence: "high" as const,
      hold: false,
    };
    // confidence不明
    expect(
      GradeEssaySchema.safeParse({ ...synthBase, confidence: "super" }).success,
    ).toBe(false);
    // hold欠落
    const { hold: _omitted, ...noHold } = synthBase;
    expect(GradeEssaySchema.safeParse(noHold).success).toBe(false);
    // improvedExample 600字超
    expect(
      GradeEssaySchema.safeParse({
        ...synthBase,
        improvedExample: "あ".repeat(601),
      }).success,
    ).toBe(false);
  });
  it("buildersは版と7禁止を含む", () => {
    expect(GRADE_ESSAY_PROMPT_VERSION).toBe("grade-v2-essay");
    const draft = buildGradeEssayDraftMessages({
      question: "Q",
      axes: ["essence", "logic", "evidence"],
      rubricHints: { essence: "h" },
      excerpt: "記事抜粋",
      answer: "回答",
    });
    const synth = buildGradeEssaySynthMessages({
      question: "Q",
      axes: ["essence", "logic", "evidence"],
      excerpt: "記事抜粋",
      answer: "回答",
      draftJson: "{}",
    });
    expect(draft.length).toBe(2);
    expect(synth.length).toBe(2);
    for (const keyword of [
      "長さ加点",
      "短文減点",
      "異視点減点",
      "奇抜混同",
      "記事外補完",
      "良い解釈",
      "自信過剰",
    ]) {
      expect(
        draft[0].content.includes(keyword) ||
          synth[0].content.includes(keyword),
        keyword,
      ).toBe(true);
    }
  });
});
