import { describe, expect, it } from "vitest";
import { getAppNav } from "../components/Sidebar";
import { getEnv } from "../lib/env";

describe("shell nav", () => {
  it("8ページのhrefを順序どおりに返す", () => {
    const hrefs = getAppNav().map((n) => n.href);
    expect(hrefs).toEqual([
      "/",
      "/analyze",
      "/library",
      "/map",
      "/review",
      "/coach",
      "/ask",
      "/settings",
    ]);
  });

  it("各ナビ項目にlabelとiconがある", () => {
    for (const item of getAppNav()) {
      expect(typeof item.label).toBe("string");
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.icon).toBeDefined();
    }
  });
});

describe("env defaults", () => {
  it("既定のOllama接続情報を返す", () => {
    const env = getEnv();
    expect(env.ollamaBaseUrl).toBe("http://127.0.0.1:11434");
    expect(env.ollamaModel).toBe("qwen3.5:4b");
    expect(typeof env.contextLen).toBe("number");
    expect(env.contextLen).toBeGreaterThan(0);
  });
});
