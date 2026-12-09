import { describe, expect, it } from "vitest";
import { GradeEssayDraftSchema, GradeEssaySchema } from "../lib/schemas";
import { STAGE_RETRY_SUFFIX } from "../lib/prompts";
import { chatParseWithRetry } from "../app/api/analyze/grade/route";
import {
  compressExcerpt,
  isPassingEssay,
  maxOf,
  resolveEssayGrade,
  shouldHold,
  shouldHoldByAxis,
  totalOf,
} from "../lib/essay";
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
});
describe("grade essay server mapping (Task 5)", () => {
  it("軸差≧2でholdし点数確定しない", () => {
    expect(shouldHold([4, 4], [4, 1])).toBe(true);
    const resolved = resolveEssayGrade(
      {
        axisScores: [
          { axis: "essence", score: 4 },
          { axis: "logic", score: 4 },
        ],
      },
      {
        axisScores: [
          { axis: "essence", score: 4 },
          { axis: "logic", score: 1 },
        ],
        confidence: "high",
        hold: false,
      },
      ["essence", "logic"],
    );
    expect(resolved.hold).toBe(true);
    expect(typeof resolved.holdReason).toBe("string");
  });
  it("excerpt 800字超は圧縮される", () => {
    expect(compressExcerpt("x".repeat(2000)).length).toBeLessThanOrEqual(800);
  });
  it("軸名突合で比較する（順序入替でも軸差を見逃さない）", () => {
    const draft = [
      { axis: "essence", score: 4 },
      { axis: "logic", score: 0 },
    ];
    const synth = [
      { axis: "logic", score: 4 },
      { axis: "essence", score: 0 },
    ];
    // index比較なら差0に見えるが、軸名突合ならessence 4vs0で差4
    expect(shouldHold([4, 0], [4, 0])).toBe(false);
    expect(shouldHoldByAxis(draft, synth)).toBe(true);
  });
  it("軸集合の不一致はholdする", () => {
    expect(
      shouldHoldByAxis(
        [{ axis: "essence", score: 3 }],
        [
          { axis: "essence", score: 3 },
          { axis: "logic", score: 3 },
        ],
      ),
    ).toBe(true);
  });
  it("confidence=lowなら軸差なしでもholdする", () => {
    const resolved = resolveEssayGrade(
      { axisScores: [{ axis: "essence", score: 3 }] },
      {
        axisScores: [{ axis: "essence", score: 3 }],
        confidence: "low",
        hold: false,
      },
      ["essence"],
    );
    expect(resolved.hold).toBe(true);
  });
  it("一致すればhold=falseでpassを返す", () => {
    const resolved = resolveEssayGrade(
      {
        axisScores: [
          { axis: "essence", score: 3 },
          { axis: "logic", score: 3 },
        ],
      },
      {
        axisScores: [
          { axis: "essence", score: 3 },
          { axis: "logic", score: 2 },
        ],
        confidence: "high",
        hold: false,
      },
      ["essence", "logic"],
    );
    expect(resolved.hold).toBe(false);
    expect(resolved.total).toBe(5);
    expect(resolved.max).toBe(8);
    expect(resolved.pass).toBe(isPassingEssay(5, 8));
  });
});
describe("grade essay builders", () => {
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
describe("grade essay parse retry (Task 5 fix)", () => {
  const validDraft = JSON.stringify({
    axisScores: [{ axis: "essence", score: 3, reason: "主張と根拠が対応" }],
    hallucinationFlags: [],
    articleUse: "あり",
  });
  it("parse失敗でもSTAGE_RETRY_SUFFIXで1回修復する", async () => {
    const seen: { role: string; content: string }[][] = [];
    const chat = async (messages: { role: string; content: string }[]) => {
      seen.push(messages);
      if (seen.length === 1) return "not json";
      return validDraft;
    };
    const result = await chatParseWithRetry(
      chat,
      [{ role: "user", content: "Q" }],
      GradeEssayDraftSchema,
    );
    expect(result.data.axisScores[0].score).toBe(3);
    expect(result.text).toBe(validDraft);
    expect(seen).toHaveLength(2);
    expect(seen[1][seen[1].length - 1]).toEqual({
      role: "user",
      content: STAGE_RETRY_SUFFIX,
    });
  });
  it("transport失敗も1回修復する", async () => {
    let calls = 0;
    const chat = async () => {
      calls += 1;
      if (calls === 1) throw new Error("down");
      return validDraft;
    };
    const result = await chatParseWithRetry(
      chat,
      [{ role: "user", content: "Q" }],
      GradeEssayDraftSchema,
    );
    expect(result.data.axisScores).toHaveLength(1);
    expect(calls).toBe(2);
  });
  it("成功時は追加呼び出ししない", async () => {
    let calls = 0;
    const chat = async (messages: { role: string; content: string }[]) => {
      calls += 1;
      return validDraft;
    };
    const base = [{ role: "user", content: "Q" }];
    await chatParseWithRetry(chat, base, GradeEssayDraftSchema);
    expect(calls).toBe(1);
    expect(base).toHaveLength(1);
  });
  it("2回連続失敗はthrowする", async () => {
    let calls = 0;
    const chat = async () => {
      calls += 1;
      return "not json";
    };
    await expect(
      chatParseWithRetry(chat, [{ role: "user", content: "Q" }], GradeEssayDraftSchema),
    ).rejects.toThrow();
    expect(calls).toBe(2);
  });
});
