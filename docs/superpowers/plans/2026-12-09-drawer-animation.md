# その他ドロワーアニメーション Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 下部ナビ「その他」で開く左ドロワーを即時表示からスライド＋フェード開閉にする。

**Architecture:** `components/Sidebar.tsx` の条件レンダリング `{open && ...}` をやめ、ドロワーを常時マウントして Tailwind の `translate-x` / `opacity` トランジションで開閉する。開閉トリガー・遷移先・PC版は不変。

**Tech Stack:** Next.js 16, React 19, Tailwind CSS 3.4

**Spec:** `docs/superpowers/specs/2026-12-09-drawer-animation-design.md`

## Global Constraints

- 変更は `components/Sidebar.tsx` のみに限定（新規依存なし、Tailwind標準ユーティリティのみ）。
- パネルは左からスライド `transition-transform duration-300 ease-out`、背景はフェード `transition-opacity duration-300 ease-out`。
- `prefers-reduced-motion` 対応として `motion-reduce:transition-none` を付与する。
- スマホ表示（`md:hidden` のドロワー部分）のみ対象。PC版 `aside` は触らない。
- 既存の開閉トリガー（その他ボタン／×／背景タップ／リンク選択）を維持し、`aria-expanded` の付け替えを維持する。

## Review Focus

- 連打（開閉アニメ中に「その他」を連打）しても最終状態が `open` と一致し、中途半端な半透明・半開きで固まらない。→ Task 1 Step 1 のクラストグルテストで固定。
- 閉状態で背景タップや裏画面操作ができず、オーバーレイがタップを透過しない（`pointer-events-none`）。→ Task 1 Step 1 で固定。
- 閉状態のパネルがキーボード操作・スクリーンリーダに露出しない（`aria-hidden="true"`＋画面外 `-translate-x-full`）。→ Task 1 Step 1 で固定。
- `prefers-reduced-motion` 環境でスライド／フェードが無効化される（`motion-reduce:transition-none` を含む）。→ Task 1 Step 1 で固定。
- デスクトップ幅（`md:` 以上）でモバイル用ドロワーがレイアウトに影響せず、PC版 `aside` の表示が変わらない（`md:hidden` 維持）。→ Task 1 Step 4 の既存テスト＋目視で固定。

---

### Task 1: モバイルドロワーを常時マウント＋スライド／フェード化

**Files:**
- Modify: `components/Sidebar.tsx:142-154`
- Test: `tests/sidebar-drawer.test.tsx`

**Interfaces:**
- Consumes: `getAppNav(): NavItem[]`（順序・href不変）、`usePathname()`（既存の `isBottomActive` ロジック不変）
- Produces: UI振る舞いのみ（新規 export なし）。開閉状態は既存の `open` useState を流用する。

- [ ] **Step 1: Write the failing test**

  `next/navigation` の `usePathname` をモックし、閉状態でもドロワーDOMが残り、開閉でクラスが切り替わることを固定する。

```tsx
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sidebar-drawer.test.tsx`
Expected: FAIL（現状は `{open && ...}` のため閉状態で `-translate-x-full` 等が存在しない）

- [ ] **Step 3: Implement open/close animation in `components/Sidebar.tsx`**

  `142-154行目` の `{open && (<div className="fixed inset-0 z-40 md:hidden">...)}` を常時マウントに置き換える。正確なシグネチャ追加なし、`open` stateを流用。方針のみ：
  - 外枠は常時 `fixed inset-0 z-40 md:hidden`＋閉時は `pointer-events-none`、かつ `aria-hidden={!open}`。
  - 背景オーバーレイは `absolute inset-0 bg-slate-900/50 transition-opacity duration-300 ease-out motion-reduce:transition-none`＋開時 `opacity-100`／閉時 `opacity-0 pointer-events-none`。
  - パネルは `absolute left-0 top-0 h-full w-64 bg-white p-4 shadow-xl dark:bg-slate-950 transition-transform duration-300 ease-out motion-reduce:transition-none`＋開時 `translate-x-0`／閉時 `-translate-x-full`。
  - その他ボタン・×ボタン・背景 `onClick`・`NavLinks onNavigate` の `setOpen(false)` 動作と `aria-expanded` は維持。`invisible` は閉じアニメを殺すため使わない（画面外＋`opacity-0`＋`pointer-events-none`＋`aria-hidden` で隠蔽する）。

- [ ] **Step 4: Run tests and typecheck to verify it passes**

Run: `npx vitest run tests/sidebar-drawer.test.tsx`
Expected: PASS

Run: `npm test`
Expected: PASS（既存 `shell.test.ts` の nav順序テストを含む全件）

Run: `npm run typecheck`
Expected: PASS（エラーなし）

- [ ] **Step 5: Commit**

```bash
git add components/Sidebar.tsx tests/sidebar-drawer.test.tsx docs/superpowers/specs/2026-12-09-drawer-animation-design.md docs/superpowers/plans/2026-12-09-drawer-animation.md
git commit -m "feat: animate mobile drawer open/close"
```
