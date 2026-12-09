// tests/quiz-essay.test.ts
import { describe, expect, it } from "vitest";
import { QuizEssaySchema } from "../lib/schemas";
import { axesForKind, compressExcerpt } from "../lib/essay";
describe("quiz essay contract", () => {
  it("3問・axes 3-4・kind被り2件まで", () => {
    const ok = { questions: [
      { kind: "discovery", question: "Q1", axes: ["essence","logic","evidence"], rubricHints: { essence: "h", logic: "h", evidence: "h" } },
      { kind: "analysis", question: "Q2", axes: ["essence","multi","evidence"], rubricHints: { essence: "h", multi: "h", evidence: "h" } },
      { kind: "proposal", question: "Q3", axes: ["essence","logic","evidence","solution"], rubricHints: { essence: "h", logic: "h", evidence: "h", solution: "h" } },
    ]};
    expect(QuizEssaySchema.safeParse(ok).success).toBe(true);
  });
  it("axes割付と圧縮", () => {
    expect(axesForKind("proposal")).toEqual(["essence","logic","evidence","solution"]);
    expect(compressExcerpt("a".repeat(2000)).length).toBeLessThanOrEqual(800);
  });
  it("axes重複・件数外・question/hints上限超・kind×3・2問を拒否する", () => {
    const q = (kind: string, axes: string[], extra: object = {}) => ({
      kind, question: "Q", axes,
      rubricHints: Object.fromEntries(axes.map((a) => [a, "h"])),
      ...extra,
    });
    const base = [
      q("discovery", ["essence", "logic", "evidence"]),
      q("analysis", ["essence", "multi", "evidence"]),
    ];
    const cases: unknown[] = [
      // 同一kind×3
      { questions: [q("discovery", ["essence","logic","evidence"]), q("discovery", ["essence","logic","evidence"]), q("discovery", ["essence","logic","evidence"])] },
      // axes重複
      { questions: [...base, q("proposal", ["essence","essence","evidence"])] },
      // axes 2件
      { questions: [...base, q("proposal", ["essence","logic"])] },
      // axes 5件
      { questions: [...base, q("proposal", ["essence","logic","multi","evidence","solution"])] },
      // question 301字
      { questions: [...base, { ...q("proposal", ["essence","logic","evidence","solution"]), question: "あ".repeat(301) }] },
      // rubricHints 201字
      { questions: [...base, { ...q("proposal", ["essence","logic","evidence","solution"]), rubricHints: { essence: "あ".repeat(201), logic: "h", evidence: "h", solution: "h" } }] },
      // rubricHints欠け（solutionに対応するhintなし）
      { questions: [...base, { kind: "proposal", question: "Q", axes: ["essence","logic","evidence","solution"], rubricHints: { essence: "h" } }] },
      // questions 2件
      { questions: base },
    ];
    for (const c of cases) {
      expect(QuizEssaySchema.safeParse(c).success).toBe(false);
    }
  });
});
