import { describe, it, expect } from "vitest";
import { chunkText } from "../lib/chunk";
import { OverviewSchema } from "../lib/schemas";
describe("analyze core", () => {
  it("chunks long text", () =>
    expect(chunkText("あ".repeat(5000)).length).toBeGreaterThan(1));
  it("rejects bad overview", () =>
    expect(OverviewSchema.safeParse({}).success).toBe(false));
});
