import { describe, expect, it, vi } from "vitest";
import {
  isAllowedUrl,
  parseNumericIPv4,
  resolveAndValidate,
} from "../lib/ssrf";
import {
  EXCERPT_CHARS,
  EXCERPT_COUNT,
  FETCH_TIMEOUT_MS,
  MAX_BYTES,
  fetchArticle,
} from "../lib/fetchArticle";

describe("isAllowedUrl", () => {
  it.each([
    "file:///etc/passwd",
    "ftp://example.com/file.txt",
    "gopher://example.com/",
    "http://localhost/news",
    "http://localhost:3000/news",
    "http://LOCALHOST/news",
    "http://127.0.0.1/news",
    "http://10.0.0.1/news",
    "http://10.255.255.1/news",
    "http://192.168.1.1/news",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/news",
    "http://[febf::1]/news",
  ])("拒否する: %s", (url) => {
    expect(isAllowedUrl(url)).toBe(false);
  });

  it.each([
    "https://example.com/news/article",
    "http://example.com/news/article",
  ])("許可する: %s", (url) => {
    expect(isAllowedUrl(url)).toBe(true);
  });

  it("不正なURLは拒否する", () => {
    expect(isAllowedUrl("not a url")).toBe(false);
    expect(isAllowedUrl("")).toBe(false);
  });

  it.each([
    "http://2130706433/",
    "http://0x7f.0.0.1/",
    "http://0x7F000001/",
    "http://0177.0.0.1/",
    "http://127.0.0.1./",
    "http://3232235521/",
  ])("数値リテラル私的IPを拒否する: %s", (url) => {
    expect(isAllowedUrl(url)).toBe(false);
  });
});

describe("parseNumericIPv4", () => {
  it.each([
    ["2130706433", "127.0.0.1"],
    ["0x7f.0.0.1", "127.0.0.1"],
    ["0x7F000001", "127.0.0.1"],
    ["0177.0.0.1", "127.0.0.1"],
    ["3232235521", "192.168.0.1"],
    ["10.0.0.1", "10.0.0.1"],
  ])("変換する: %s -> %s", (input, expected) => {
    expect(parseNumericIPv4(input)).toBe(expected);
  });

  it.each(["example.com", "", "1.2.3.4.5", "0x", "09.0.0.1", "999.999.999.999"])(
    "ホスト名・不正値はnull: %s",
    (input) => {
      expect(parseNumericIPv4(input)).toBeNull();
    },
  );
});

describe("resolveAndValidate", () => {
  it.each([
    "http://localhost/news",
    "http://127.0.0.1/news",
    "http://2130706433/news",
    "http://0x7f.0.0.1/news",
    "http://0177.0.0.1/news",
    "http://10.0.0.1/news",
    "http://192.168.1.1/news",
    "http://169.254.169.254/latest/meta-data/",
    "file:///etc/passwd",
    "ftp://example.com/file.txt",
  ])("拒否する: %s", async (url) => {
    await expect(resolveAndValidate(url)).rejects.toThrow();
  });
});

describe("fetchArticle", () => {
  // サンドボックスのDNSは全ホストを127.0.0.1に解決するため、公開IPを返す差し替えを使う
  const publicLookup = async () => ["93.184.216.34"];

  const htmlDoc = (body: string): string =>
    `<html><head><title>T</title><meta property="og:site_name" content="S"/></head><body><article><p>${body}</p></article></body></html>`;

  const mockFetch = (impl: (url: string) => Promise<Response>): typeof fetch =>
    (async (url: unknown) => impl(String(url))) as unknown as typeof fetch;

  const htmlFetch = (body: string, contentType = "text/html; charset=utf-8") =>
    mockFetch(
      async () =>
        new Response(htmlDoc(body), {
          headers: { "content-type": contentType },
        }),
    );

  it("定数: タイムアウト10秒・上限2MB・抜粋500字×3", () => {
    expect(FETCH_TIMEOUT_MS).toBe(10_000);
    expect(MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(EXCERPT_CHARS).toBe(500);
    expect(EXCERPT_COUNT).toBe(3);
  });

  it("リダイレクト先の私的IPを再検証で拒否する", async () => {
    const f = vi.fn(
      mockFetch(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "http://169.254.169.254/latest/" },
          }),
      ),
    );
    await expect(
      fetchArticle("https://example.com/a", f, { lookup: publicLookup }),
    ).rejects.toMatchObject({ code: "SSRF_BLOCKED" });
    // 2件目の取得前に遮断される
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("正規ホストへのリダイレクトは追随する", async () => {
    const f = mockFetch(async (url) =>
      url === "https://example.com/a"
        ? new Response(null, {
            status: 302,
            headers: { location: "https://example.com/b" },
          })
        : new Response(htmlDoc("hello"), {
            headers: { "content-type": "text/html" },
          }),
    );
    const article = await fetchArticle("https://example.com/a", f, {
      lookup: publicLookup,
    });
    expect(article.excerpt).toEqual(["hello"]);
    expect(article.site).toBe("S");
  });

  it("リダイレクト4回目で失敗する", async () => {
    const f = vi.fn(
      mockFetch(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://example.com/next" },
          }),
      ),
    );
    await expect(
      fetchArticle("https://example.com/a", f, { lookup: publicLookup }),
    ).rejects.toMatchObject({ code: "FETCH_FAILED" });
    expect(f).toHaveBeenCalledTimes(4);
  });

  it("タイムアウトはTIMEOUT（10秒）", async () => {
    vi.useFakeTimers();
    try {
      const hanging = ((_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        })) as unknown as typeof fetch;
      const pending = fetchArticle("https://example.com/slow", hanging, {
        lookup: publicLookup,
      });
      const assertion = expect(pending).rejects.toMatchObject({
        code: "TIMEOUT",
        status: 504,
      });
      await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS + 1000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it("Content-Length超過は本文を読まずにTOO_LARGE", async () => {
    const f = vi.fn(
      mockFetch(
        async () =>
          new Response("x", {
            headers: {
              "content-type": "text/html",
              "content-length": String(MAX_BYTES + 1),
            },
          }),
      ),
    );
    await expect(
      fetchArticle("https://example.com/big", f, { lookup: publicLookup }),
    ).rejects.toMatchObject({ code: "TOO_LARGE", status: 413 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("ストリーミング超過もTOO_LARGE", async () => {
    const chunk = new Uint8Array(256 * 1024);
    let n = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (n++ < 9) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const f = mockFetch(
      async () =>
        new Response(stream, { headers: { "content-type": "text/html" } }),
    );
    await expect(
      fetchArticle("https://example.com/big", f, { lookup: publicLookup }),
    ).rejects.toMatchObject({ code: "TOO_LARGE", status: 413 });
  });

  it("HTML以外はUNSUPPORTED_CONTENT", async () => {
    await expect(
      fetchArticle(
        "https://example.com/f.pdf",
        htmlFetch("x", "application/pdf"),
        { lookup: publicLookup },
      ),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CONTENT", status: 415 });
    const noType = mockFetch(async () => new Response("<html></html>"));
    await expect(
      fetchArticle("https://example.com/n", noType, { lookup: publicLookup }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CONTENT" });
  });

  it("抜粋は500字×最大3件、全文は返さない", async () => {
    const article = await fetchArticle(
      "https://example.com/long",
      htmlFetch("あ".repeat(1200)),
      { lookup: publicLookup },
    );
    expect(article.excerpt).toHaveLength(3);
    expect(article.excerpt[0]).toHaveLength(500);
    expect(article.excerpt[2]).toHaveLength(200);
    expect(article.chars).toBe(1200);
  });
});
