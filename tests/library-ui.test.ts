import { describe, it, expect } from "vitest";
import { toggleSelectedId } from "../lib/library-ui";

describe("toggleSelectedId", () => {
  it("returns id when nothing selected", () => {
    expect(toggleSelectedId(null, "a1")).toBe("a1");
  });
  it("returns null when tapping the open row", () => {
    expect(toggleSelectedId("a1", "a1")).toBeNull();
  });
  it("switches to the other row", () => {
    expect(toggleSelectedId("a1", "a2")).toBe("a2");
  });
});
