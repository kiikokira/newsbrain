import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";

// Real PNG dimension check: parse the IHDR chunk (no image deps, no mocks).
function pngSize(path: string): { width: number; height: number } {
  const buf = readFileSync(path);
  expect([...buf.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe("pwa home-screen icons", () => {
  it("manifest is valid JSON with PNG entries and keeps the SVG entry", () => {
    const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
    const icons = manifest.icons as Array<{
      src: string;
      sizes: string;
      type: string;
      purpose: string;
    }>;
    expect(Array.isArray(icons)).toBe(true);
    expect(icons).toContainEqual({
      src: "/icons/icon.svg",
      sizes: "any",
      type: "image/svg+xml",
      purpose: "any",
    });
    expect(icons).toContainEqual({
      src: "/icons/icon-192.png",
      sizes: "192x192",
      type: "image/png",
      purpose: "any",
    });
    expect(icons).toContainEqual({
      src: "/icons/icon-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "any",
    });
    expect(icons).toContainEqual({
      src: "/icons/maskable-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    });
    // Every manifest PNG src must resolve to a file under public/.
    for (const icon of icons.filter((i) => i.type === "image/png")) {
      expect(existsSync(`public${icon.src}`)).toBe(true);
    }
  });

  it.each([
    ["public/icons/icon-192.png", 192, 192],
    ["public/icons/icon-512.png", 512, 512],
    ["public/icons/maskable-512.png", 512, 512],
    ["public/apple-touch-icon.png", 180, 180],
  ])("%s is %dx%d", (path, w, h) => {
    expect(pngSize(path)).toEqual({ width: w, height: h });
  });

  it("layout metadata wires favicon + PNG fallbacks and apple-touch-icon", () => {
    const src = readFileSync("app/layout.tsx", "utf8");
    for (const ref of [
      "/icons/icon.svg",
      "/icons/icon-192.png",
      "/icons/icon-512.png",
      "/apple-touch-icon.png",
    ]) {
      expect(src).toContain(ref);
    }
    expect(src).toContain("apple:");
    expect(src).not.toContain("maskable-512");
  });
});
