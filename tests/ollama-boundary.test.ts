import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyStatus, isOllamaStatusState } from "../lib/ollama";

const root = join(__dirname, "..");

function src(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

describe("classifyStatus full contract (6 states, single function)", () => {
  it("未取得はchecking", () => {
    expect(classifyStatus(undefined, false)).toBe("checking");
    expect(classifyStatus(null, false)).toBe("checking");
  });

  it("処理中はbusy", () => {
    expect(classifyStatus(undefined, true)).toBe("busy");
    expect(classifyStatus({ ok: true, models: ["m"] }, true)).toBe("busy");
  });

  it("通信失敗はerror", () => {
    expect(classifyStatus(undefined, false, true)).toBe("error");
  });

  it("接続不可はdown", () => {
    expect(classifyStatus({ ok: false, models: [] }, false)).toBe("down");
  });

  it("モデル無しはno-model", () => {
    expect(classifyStatus({ ok: true, models: [] }, false)).toBe("no-model");
  });

  it("接続＋モデル有りはconnected", () => {
    expect(classifyStatus({ ok: true, models: ["m"] }, false)).toBe(
      "connected",
    );
  });

  it("isOllamaStatusStateは6状態のみ受け付ける", () => {
    for (const s of [
      "connected",
      "checking",
      "down",
      "no-model",
      "busy",
      "error",
    ] as const) {
      expect(isOllamaStatusState(s)).toBe(true);
    }
    expect(isOllamaStatusState("unknown")).toBe(false);
    expect(isOllamaStatusState(undefined)).toBe(false);
  });
});

describe("client/server boundary", () => {
  const clientFiles = [
    "hooks/useOllamaStatus.ts",
    "components/OllamaBadge.tsx",
    "app/settings/page.tsx",
  ];

  it.each(clientFiles)("%s はサーバー専用モジュールをimportしない", (f) => {
    const text = src(f);
    expect(text).not.toContain("ollama-server");
  });

  it.each(clientFiles)("%s はOllama直呼びのfetchを含まない", (f) => {
    const text = src(f);
    expect(text).not.toContain("/api/tags");
    expect(text).not.toContain("/api/chat");
  });

  it("クライアント安全モジュールはfetchもenvも含まない", () => {
    const text = src("lib/ollama.ts");
    expect(text).not.toContain("fetch(");
    expect(text).not.toContain("./env");
    expect(text).not.toContain("ollama-server");
  });
});
