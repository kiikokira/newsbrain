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
});
