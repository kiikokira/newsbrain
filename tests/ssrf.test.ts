import { describe, expect, it } from "vitest";
import { isAllowedUrl, resolveAndValidate } from "../lib/ssrf";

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
});

describe("resolveAndValidate", () => {
  it.each([
    "http://localhost/news",
    "http://127.0.0.1/news",
    "http://10.0.0.1/news",
    "http://192.168.1.1/news",
    "http://169.254.169.254/latest/meta-data/",
    "file:///etc/passwd",
    "ftp://example.com/file.txt",
  ])("拒否する: %s", async (url) => {
    await expect(resolveAndValidate(url)).rejects.toThrow();
  });
});
