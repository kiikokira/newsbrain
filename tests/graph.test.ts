import { describe, it, expect } from "vitest";
import { filterEdges } from "../lib/graph";
describe("graph", () => {
  it("drops low score", ()=> expect(filterEdges([{score:0.2} as any]).length).toBe(0));
  it("keeps high score", ()=> expect(filterEdges([{score:0.8} as any]).length).toBe(1));
});
