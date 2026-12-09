// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ConfirmDialog from "../components/ConfirmDialog";

describe("ConfirmDialog", () => {
  it("returns null when closed", () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog open={false} message="この記事を削除しますか？" onConfirm={() => {}} onCancel={() => {}} />,
    );
    expect(html).toBe("");
  });
  it("renders message and actions", () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog open={true} message="この記事を削除しますか？" onConfirm={() => {}} onCancel={() => {}} />,
    );
    expect(html).toContain("この記事を削除しますか？");
    expect(html).toContain("キャンセル");
    expect(html).toContain("削除");
    expect(html).toContain("alertdialog");
  });
});
