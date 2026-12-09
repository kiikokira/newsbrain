import { describe, it, expect } from "vitest";
import { isSafeHttpUrl } from "../lib/validate";

describe("isSafeHttpUrl", () => {
  it("http/https（大文字小文字・前後空白を許容）はtrue", () => {
    expect(isSafeHttpUrl("https://example.com/a")).toBe(true);
    expect(isSafeHttpUrl("HTTP://example.com/a")).toBe(true);
    expect(isSafeHttpUrl("  https://example.com/a  ")).toBe(true);
  });
  it("javascript:・data:などのスキームはfalse", () => {
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl(" JavaScript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
  });
  it("相対URL・スキーム欠落・空文字はfalse", () => {
    expect(isSafeHttpUrl("/news/1")).toBe(false);
    expect(isSafeHttpUrl("example.com/a")).toBe(false);
    expect(isSafeHttpUrl("https:/example.com/a")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
  });
});
