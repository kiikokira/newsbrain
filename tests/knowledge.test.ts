import { describe, expect, it } from "vitest";
import { KnowledgeSchema } from "../lib/schemas";
import {
  KNOWLEDGE_PROMPT_VERSION,
  buildKnowledgeMessages,
} from "../lib/prompts";
import { parseKnowledgeInput } from "../app/api/analyze/knowledge/route";

const validKnowledge = {
  themes: ["T"],
  problems: ["P"],
  causes: ["C"],
  fields: ["AI"],
  examples: [{ text: "E", provenance: "article" as const }],
  solutions: [{ text: "S", merits: "M", demerits: "D" }],
  transferable: ["X"],
  factVsInference: "fact/inferred分離文",
};

describe("knowledge contract", () => {
  it("事実と推測を分離する", () => {
    expect(KnowledgeSchema.safeParse(validKnowledge).success).toBe(true);
  });
  it("provenance欠落は拒否する", () => {
    expect(
      KnowledgeSchema.safeParse({
        ...validKnowledge,
        examples: [{ text: "E" }],
      }).success,
    ).toBe(false);
  });
  it("不正なprovenance値は拒否する", () => {
    expect(
      KnowledgeSchema.safeParse({
        ...validKnowledge,
        examples: [{ text: "E", provenance: "unknown" }],
      }).success,
    ).toBe(false);
  });
  it("factVsInference空欄は拒否する", () => {
    expect(
      KnowledgeSchema.safeParse({ ...validKnowledge, factVsInference: "" })
        .success,
    ).toBe(false);
  });
  it("solutionsのmerits/demerits欠落は拒否する", () => {
    expect(
      KnowledgeSchema.safeParse({
        ...validKnowledge,
        solutions: [{ text: "S", merits: "M" }],
      }).success,
    ).toBe(false);
  });
});

describe("knowledge prompts", () => {
  it("版はknowledge-v1", () => {
    expect(KNOWLEDGE_PROMPT_VERSION).toBe("knowledge-v1");
  });
  it("systemはprovenance必須と事実／推測分離を指示する", () => {
    const [system] = buildKnowledgeMessages({
      excerpt: "記事抜粋",
      summary: "要約",
      points: ["要点1"],
      answerPoints: "回答要点",
    });
    expect(system.role).toBe("system");
    expect(system.content).toContain("provenance");
    expect(system.content).toContain("事実");
    expect(system.content).toContain("推測");
  });
});

describe("knowledge input (Task 7 privacy)", () => {
  it("excerptは800字・answerPointsは400字に切り詰めて送信する", () => {
    const parsed = parseKnowledgeInput({
      excerpt: "a".repeat(2000),
      summary: "要約",
      points: ["要点1"],
      answerPoints: "b".repeat(2000),
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.excerpt.length).toBeLessThanOrEqual(800);
    expect(parsed!.answerPoints.length).toBeLessThanOrEqual(400);
    const messages = buildKnowledgeMessages(parsed!);
    expect(messages).toHaveLength(2);
    expect(messages[1].content).toContain("回答要点");
  });
  it("不正入力は拒否する", () => {
    expect(parseKnowledgeInput({})).toBeNull();
    expect(
      parseKnowledgeInput({
        excerpt: "抜粋",
        summary: "",
        points: ["要点"],
        answerPoints: "回答要点",
      }),
    ).toBeNull();
    expect(
      parseKnowledgeInput({
        excerpt: "抜粋",
        summary: "要約",
        points: [],
        answerPoints: "回答要点",
      }),
    ).toBeNull();
  });
});
