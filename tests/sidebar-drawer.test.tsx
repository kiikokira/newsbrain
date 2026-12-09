// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
import { renderToStaticMarkup } from "react-dom/server";
import Sidebar from "../components/Sidebar";

describe("mobile drawer animation", () => {
  it("stays mounted with slide/fade transition classes", () => {
    const html = renderToStaticMarkup(<Sidebar />);
    expect(html).toContain("-translate-x-full");
    expect(html).toContain("transition-transform");
    expect(html).toContain("duration-300");
    expect(html).toContain("ease-out");
    expect(html).toContain("transition-opacity");
    expect(html).toContain("opacity-0");
    expect(html).toContain("pointer-events-none");
    expect(html).toContain("motion-reduce:transition-none");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("md:hidden");
  });
});
