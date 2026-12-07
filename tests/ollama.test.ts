import { describe, expect, it } from "vitest";
import { classifyStatus } from "../lib/ollama";

describe("classifyStatus", () => {
  it("接続不可はdown", () => {
    expect(classifyStatus({ ok: false, models: [] }, false)).toBe("down");
  });

  it("モデル無しはno-model", () => {
    expect(classifyStatus({ ok: true, models: [] }, false)).toBe("no-model");
  });

  it("接続＋モデル有りはconnected", () => {
    expect(classifyStatus({ ok: true, models: ["qwen3.5:4b"] }, false)).toBe(
      "connected",
    );
  });
});
