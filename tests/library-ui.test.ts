import { describe, it, expect } from "vitest";
import { toggleSelectedId, nextPendingDeleteId, isConfirmingDelete } from "../lib/library-ui";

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

describe("delete confirm", () => {
  it("requests confirm for the tapped row", () => {
    expect(nextPendingDeleteId(null, "a1")).toBe("a1");
  });
  it("switches confirm to the other row", () => {
    expect(nextPendingDeleteId("a1", "a2")).toBe("a2");
  });
  it("detects confirming row only", () => {
    expect(isConfirmingDelete("a1", "a1")).toBe(true);
    expect(isConfirmingDelete("a1", "a2")).toBe(false);
    expect(isConfirmingDelete(null, "a1")).toBe(false);
  });
});
