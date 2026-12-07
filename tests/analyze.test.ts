import { describe, it, expect, vi, beforeEach } from "vitest";
import { chunkText } from "../lib/chunk";
import { OverviewSchema } from "../lib/schemas";
import {
  cacheGet,
  cacheKey,
  cacheSet,
  clearCache,
  hashArticle,
} from "../lib/cache";

const validOverview = {
  summary: "【事実】これは要旨である。",
  points: ["【事実】要点1", "【背景】要点2", "【推測】要点3"],
  background: "【背景】これは背景説明である。",
  provenance: ["article", "general", "inferred"],
};

describe("analyze core", () => {
  it("chunks long text", () =>
    expect(chunkText("あ".repeat(5000)).length).toBeGreaterThan(1));
  it("rejects bad overview", () =>
    expect(OverviewSchema.safeParse({}).success).toBe(false));
  it("accepts a valid overview", () =>
    expect(OverviewSchema.safeParse(validOverview).success).toBe(true));
  it("rejects provenance length mismatch", () =>
    expect(
      OverviewSchema.safeParse({
        ...validOverview,
        provenance: ["article"],
      }).success,
    ).toBe(false));
  it("hashes deterministically", () => {
    expect(hashArticle("abc")).toBe(hashArticle("abc"));
    expect(hashArticle("abc")).not.toBe(hashArticle("abd"));
  });
  it("keys cache by hash, model and version", () => {
    const h = hashArticle("abc");
    expect(cacheKey(h, "m1", "v1")).not.toBe(cacheKey(h, "m2", "v1"));
    expect(cacheKey(h, "m1", "v1")).not.toBe(cacheKey(h, "m1", "v2"));
  });
  it("roundtrips cache entries", () => {
    clearCache();
    const key = cacheKey(hashArticle("abc"), "m", "v");
    expect(cacheGet(key)).toBeNull();
    cacheSet(key, validOverview);
    expect(cacheGet(key)).toEqual(validOverview);
    clearCache();
  });
});

describe("hierarchical", () => {
  it("5000字は3チャンク以上かつチャンク要約ビルダーを持つ", async () => {
    const { chunkText } = await import("../lib/chunk");
    expect(chunkText("あ".repeat(5000)).length).toBeGreaterThanOrEqual(3);
    const prompts = await import("../lib/prompts");
    expect(prompts.PROMPT_VERSION).toBe("overview-v3");
    expect(typeof prompts.buildChunkSummaryMessages).toBe("function");
    const messages = prompts.buildChunkSummaryMessages("あ".repeat(1500));
    expect(messages.length).toBeGreaterThanOrEqual(2);
    expect(messages.map((m) => m.content).join("\n")).toContain("summary");
    const { SummarySchema } = await import("../lib/schemas");
    expect(
      SummarySchema.safeParse({ summary: "【事実】テスト要約。" }).success,
    ).toBe(true);
  });
});

const mockedChatOllama = vi.hoisted(() => vi.fn());

vi.mock("../lib/ollama-server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/ollama-server")>();
  return { ...actual, chatOllama: mockedChatOllama };
});

function mockOverviewChat(): void {
  let chunkIndex = 0;
  mockedChatOllama.mockImplementation(
    async (args: {
      messages: { role: string; content: string }[];
    }): Promise<unknown> => {
      const system = args.messages[0]?.content ?? "";
      if (system.includes("このチャンクの要旨")) {
        const content = JSON.stringify({
          summary: `【事実】チャンク${chunkIndex++}の要約。`,
        });
        return { message: { content } };
      }
      if (system.includes("重要点3〜5件")) {
        return {
          message: {
            content: JSON.stringify({
              points: ["【事実】要点1", "【背景】要点2", "【推測】要点3"],
              provenance: ["article", "general", "inferred"],
            }),
          },
        };
      }
      if (system.includes("一般的背景知識")) {
        return {
          message: { content: JSON.stringify({ background: "【背景】背景説明。" }) },
        };
      }
      return {
        message: { content: JSON.stringify({ summary: "【事実】全体の要旨。" }) },
      };
    },
  );
}

function postOverview(text: string): Promise<Request> {
  return Promise.resolve(
    new Request("http://localhost/api/analyze/overview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  );
}

describe("hierarchical route", () => {
  beforeEach(async () => {
    const { clearCache } = await import("../lib/cache");
    clearCache();
    mockedChatOllama.mockReset();
    mockOverviewChat();
  });

  it("単一チャンクは従来経路のまま", async () => {
    const { chunkText, pickPrimaryChunks } = await import("../lib/chunk");
    const chunks = chunkText("あ".repeat(500));
    expect(chunks).toHaveLength(1);
    expect(pickPrimaryChunks(chunks).join("").length).toBeGreaterThan(0);
  });

  it("束ね中間文は上限3000字に収める", async () => {
    const route = await import("../app/api/analyze/overview/route");
    expect(route.INTERMEDIATE_BUNDLE_LIMIT).toBe(3000);
    const bundled = route.buildIntermediateText([
      "あ".repeat(2000),
      "い".repeat(2000),
    ]);
    expect(bundled.length).toBeLessThanOrEqual(3000);
    expect(route.buildIntermediateText([])).toBe("");
  });

  it("単一チャンクはLLM3回で従来通り返す", async () => {
    const route = await import("../app/api/analyze/overview/route");
    const res = await route.POST(await postOverview("あ".repeat(500)));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: string;
      points: string[];
      background: string;
      provenance: string[];
      fromCache: boolean;
    };
    expect(body.summary).toContain("【事実】");
    expect(body.points).toHaveLength(3);
    expect(body.background).toContain("【背景】");
    expect(body.provenance).toHaveLength(3);
    expect(body.fromCache).toBe(false);
    expect(mockedChatOllama).toHaveBeenCalledTimes(3);
  });

  it("複数チャンクは各要約→束ね→最終3段階で返す", async () => {
    const { chunkText } = await import("../lib/chunk");
    const text = "あ".repeat(5000);
    expect(chunkText(text)).toHaveLength(4);
    const route = await import("../app/api/analyze/overview/route");
    const res = await route.POST(await postOverview(text));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: string;
      points: string[];
      background: string;
      provenance: string[];
      fromCache: boolean;
    };
    expect(body.summary).toContain("【事実】");
    expect(body.points).toHaveLength(3);
    expect(body.background).toContain("【背景】");
    expect(body.provenance).toHaveLength(3);
    expect(body.fromCache).toBe(false);
    // 4チャンク要約＋最終3段階＝7回
    expect(mockedChatOllama).toHaveBeenCalledTimes(7);
    // 最終要約の入力にチャンク要約が束ねられている
    const summaryCalls = mockedChatOllama.mock.calls.filter((c) =>
      String(c[0].messages?.[0]?.content ?? "").includes("記事の要旨"),
    );
    expect(summaryCalls).toHaveLength(1);
    const userContent = String(summaryCalls[0][0].messages?.[1]?.content ?? "");
    expect(userContent).toContain("チャンク0の要約");
    expect(userContent).toContain("チャンク3の要約");
    expect(userContent.length).toBeLessThanOrEqual(3000 + 200);
  });
});

describe("hierarchical final fixes", () => {
  beforeEach(async () => {
    const { clearCache } = await import("../lib/cache");
    clearCache();
    mockedChatOllama.mockReset();
    mockOverviewChat();
  });

  it("~1600字のtiny-tail2チャンクは高速3-call経路に残る", async () => {
    const { chunkText, isHierarchicalInput } = await import("../lib/chunk");
    const text = "あ".repeat(1600);
    expect(chunkText(text)).toHaveLength(2);
    expect(isHierarchicalInput(text)).toBe(false);
    expect(isHierarchicalInput("あ".repeat(500))).toBe(false);
    expect(isHierarchicalInput("あ".repeat(5000))).toBe(true);
    const route = await import("../app/api/analyze/overview/route");
    const res = await route.POST(await postOverview(text));
    expect(res.status).toBe(200);
    expect(mockedChatOllama).toHaveBeenCalledTimes(3);
  });

  it("階層fan-outは先頭6チャンクにcapされmutex占有が有界", async () => {
    const { chunkText, MAX_HIERARCHICAL_CHUNKS } = await import("../lib/chunk");
    expect(MAX_HIERARCHICAL_CHUNKS).toBe(6);
    const text = "あ".repeat(20000);
    expect(chunkText(text).length).toBeGreaterThan(6);
    const route = await import("../app/api/analyze/overview/route");
    const res = await route.POST(await postOverview(text));
    expect(res.status).toBe(200);
    // 6チャンク要約＋最終3段階＝9回（7件目以降は切り捨て）
    expect(mockedChatOllama).toHaveBeenCalledTimes(9);
  });

  it("束ねは要約単位で丸ごと取り込み文を分断しない", async () => {
    const route = await import("../app/api/analyze/overview/route");
    // 2件目は上限超過のため丸ごと落とし、先頭1件のまま文を切らない
    const bundled = route.buildIntermediateText([
      "あ".repeat(2000),
      "い".repeat(2000),
    ]);
    expect(bundled).toBe("あ".repeat(2000));
    expect(bundled).not.toContain("い");
    // 複数件が収まる場合は全件結合
    expect(route.buildIntermediateText(["A。", "B。"], 100)).toBe("A。\n\nB。");
    // 先頭1件だけで超過する場合は文境界で切り詰める
    expect(
      route.buildIntermediateText(["第一文。第二文。第三文。"], 7),
    ).toBe("第一文。");
    expect(route.buildIntermediateText([])).toBe("");
  });
});
