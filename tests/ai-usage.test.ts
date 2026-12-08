import { describe, expect, it } from "vitest";
import { AI_MODELS, DEFAULT_AI_MODEL, isAllowedModel, isBlockedPaidModel } from "../lib/ai/models";
import { addDelta, canRunAI, dayKeyUTC, estimateNeurons, resolveNeurons, usageLevel, DAILY_FREE_NEURONS } from "../lib/ai/usage";

describe("ai models allowlist", () => {
  it("既定はFree確実なgemma", () => {
    expect(DEFAULT_AI_MODEL).toBe("@cf/google/gemma-4-26b-a4b-it");
    expect(isAllowedModel(DEFAULT_AI_MODEL)).toBe(true);
  });
  it("allowlist外は拒否", () => {
    expect(isAllowedModel("@cf/unknown/model")).toBe(false);
    expect(isAllowedModel("gpt-4")).toBe(false);
  });
  it("有料疑いモデルを遮断", () => {
    expect(isBlockedPaidModel("glm-5-ultra")).toBe(true);
    expect(isBlockedPaidModel("@cf/google/gemma-4-26b-a4b-it")).toBe(false);
  });
  it("廃止モデルを含まない", () => {
    expect(AI_MODELS.every((m) => !m.deprecated)).toBe(true);
  });
});

describe("usage guard", () => {
  it("UTC日キー", () => {
    expect(dayKeyUTC(new Date("2026-01-01T00:00:00Z"))).toBe("2026-01-01");
  });
  it("実測優先・なければ推定", () => {
    const measured = resolveNeurons({
      model: DEFAULT_AI_MODEL,
      inputTokens: 1000,
      outputTokens: 500,
      neurons: 42,
      measured: true,
      kind: "analyze",
    });
    expect(measured).toEqual({ neurons: 42, measured: true });
    const est = resolveNeurons({
      model: DEFAULT_AI_MODEL,
      inputTokens: 1000,
      outputTokens: 500,
      measured: false,
      kind: "analyze",
    });
    expect(est.measured).toBe(false);
    expect(est.neurons).toBe(estimateNeurons(DEFAULT_AI_MODEL, 1000, 500));
  });
  it("20%/10%/枯渇の境界", () => {
    expect(usageLevel(0)).toBe("ok");
    expect(usageLevel(DAILY_FREE_NEURONS * 0.81)).toBe("warn");
    expect(usageLevel(DAILY_FREE_NEURONS * 0.91)).toBe("strong-warn");
    expect(usageLevel(DAILY_FREE_NEURONS)).toBe("exhausted");
    expect(canRunAI(DAILY_FREE_NEURONS)).toBe(false);
    expect(canRunAI(DAILY_FREE_NEURONS - 1)).toBe(true);
  });
  it("日次加算と日跨ぎリセット", () => {
    const d1 = { day: "2026-01-01", totalNeurons: 100, byModel: {}, entries: 1 };
    const next = addDelta(d1, {
      model: DEFAULT_AI_MODEL,
      inputTokens: 2000,
      outputTokens: 0,
      measured: false,
      kind: "quiz",
    }, new Date("2026-01-01T12:00:00Z"));
    expect(next.day).toBe("2026-01-01");
    expect(next.totalNeurons).toBeGreaterThan(100);
    const rolled = addDelta(next, {
      model: DEFAULT_AI_MODEL,
      inputTokens: 10,
      outputTokens: 10,
      measured: false,
      kind: "ask",
    }, new Date("2026-01-02T00:00:01Z"));
    expect(rolled.day).toBe("2026-01-02");
    expect(rolled.entries).toBe(1);
  });
});
