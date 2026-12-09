# 削除確認ダイアログ統一 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 削除確認3か所を共通のiOS風 `ConfirmDialog` に統一する。

**Architecture:** 新規 `components/ConfirmDialog.tsx`（props駆動の薄い表示部品、背景dim＋中央カード＋`[キャンセル] [削除]`）を作り、3画面は開閉stateと実行ハンドラだけ持つ。行内2度押しUIと不要化ヘルパーは撤去する。

**Tech Stack:** Next.js 16 + React 19, TypeScript, Tailwind, vitest 5（`react-dom/server` の静的マークアップ検証＋手動スモーク）

**Spec:** `docs/superpowers/specs/2026-12-09-delete-confirm-dialog-design.md`

## Global Constraints
- 対象は新規 `components/ConfirmDialog.tsx` ＋ `app/library/page.tsx`・`app/map/page.tsx`・`app/settings/page.tsx` の配線のみ。データ層は触らない。
- 既存のTailwind・ダーク対応を維持。`role="alertdialog"`＋`aria-modal`＋フォーカスの基本対応のみ。
- 通知文言（`削除しました。` 等）は変えない。
- `window.confirm` への回帰はしない。行内2度押しUIは残さない。一括削除・Undo・スワイプ削除は対象外。新規UIライブラリ導入はしない。

## Review Focus
- `open=false` のとき何も描画されず背景操作に影響しない。→ Task 1 の `returns null when closed` がピン留め。
- メッセージ・`キャンセル`・`削除`（赤系）が描画される。→ Task 1 の `renders message and actions` がピン留め。
- キャンセル／Esc／背景タップで削除が実行されない。→ Task 2/3/4 の手動スモーク手順（キャンセル操作後に一覧・通知が不変）がピン留め。
- `削除` 実行後にダイアログが閉じ、一覧・通知が更新される。→ Task 2/3/4 の手動スモーク手順（削除実行後の閉鎖＋通知確認）がピン留め。
- 全削除の文言が記事・関連の文言と混同されない。→ Task 4 の手動スモーク手順（ exact 文言の目視）がピン留め。

---

### Task 1: ConfirmDialog 部品＋マークアップテスト

**Files:**
- Create: `components/ConfirmDialog.tsx`
- Test: `tests/confirm-dialog.test.tsx`

**Interfaces:**
- Consumes: なし（新規部品）。
- Produces:
  - `export default function ConfirmDialog(props: { open: boolean; message: string; title?: string; confirmLabel?: string; onConfirm: () => void; onCancel: () => void }): ReactNode`
  - `open=false` → `null`。`open=true` → 背景overlay（`fixed inset-0`）＋中央カード＋`role="alertdialog"`＋`aria-modal="true"`＋メッセージ＋`キャンセル`＋`confirmLabel ?? "削除"`（赤系 `text-red-600 dark:text-red-400`）。Escで `onCancel`、背景クリックで `onCancel`。
  - Task 2〜4 はこのprops契約を使う。

- [ ] **Step 1: Write the failing test**

```tsx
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/confirm-dialog.test.tsx`
Expected: FAIL with "Failed to resolve import ../components/ConfirmDialog"

- [ ] **Step 3: Implement `ConfirmDialog` in `components/ConfirmDialog.tsx`**

props契約通りの薄い表示部品。既存の `rounded-lg border border-slate-300 dark:border-slate-700` 系クラスを流用し、削除ボタンのみ赤系にする。`useEffect` でEscキー時に `onCancel`。初期フォーカスは `autoFocus` をキャンセルボタンに付ける（誤って削除にフォーカスさせない）。

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/confirm-dialog.test.tsx`
Expected: PASS

Run: `npm run typecheck`
Expected: PASS（エラーなし）

- [ ] **Step 5: Commit**

```bash
git add components/ConfirmDialog.tsx tests/confirm-dialog.test.tsx
git commit -m "feat: add shared ConfirmDialog"
```

### Task 2: ライブラリ配線（ダイアログ化＋行内UI撤去）

**Files:**
- Modify: `app/library/page.tsx`
- Modify: `lib/library-ui.ts`
- Modify: `tests/library-ui.test.ts`
- Test: `tests/confirm-dialog.test.tsx`（回帰のみ）

**Interfaces:**
- Consumes: Task 1 の `ConfirmDialog` props契約。
- Produces: なし（後続なし）。

- [ ] **Step 1: Update the failing test（不要化ヘルパーのテストを削除）**

`tests/library-ui.test.ts` から `nextPendingDeleteId`／`isConfirmingDelete` の import と `describe("delete confirm")` ブロックを削除し、`toggleSelectedId` の3件だけ残す。削除直後に実行すると FAIL（関数がまだ存在する間は型・lint上の未使用ではなく、次Stepと対になる）。

- [ ] **Step 2: Run test to verify current state**

Run: `npx vitest run tests/library-ui.test.ts tests/confirm-dialog.test.tsx`
Expected: PASS（現状維持の確認。Step 3-4 の撤去・配線後に再実行する）

- [ ] **Step 3: Rewire `app/library/page.tsx` and trim `lib/library-ui.ts`**

`lib/library-ui.ts` から `nextPendingDeleteId`／`isConfirmingDelete` を削除（`toggleSelectedId` は残す）。ページ側：`pendingDeleteId` state と行内 `本当に削除しますか？ [はい] [いいえ]` 表示を撤去し、`confirmTargetId: string | null` state を追加。削除ボタン押下で `setConfirmTargetId(a.id)`、`ConfirmDialog` に `message="この記事を削除しますか？"`＋`title={対象記事タイトル}` を渡す。`onConfirm` は従来の削除処理（`deleteArticle`＋一覧更新＋詳細リセット＋`削除しました。`）後に `setConfirmTargetId(null)`。`onCancel` は `setConfirmTargetId(null)` のみ。通知文言・fav・トグル動作は不変。

- [ ] **Step 4: Run tests and typecheck to verify it passes**

Run: `npx vitest run tests/library-ui.test.ts tests/confirm-dialog.test.tsx`
Expected: PASS

Run: `npm run typecheck`
Expected: PASS（エラーなし）

Run: `npm test`
Expected: PASS（既存全テストに回帰なし）

- [ ] **Step 5: Manual smoke（dev server）**

Run: `npm run dev`、`http://localhost:3000/library` を開き、(1) 記事削除→ダイアログにタイトル＋`この記事を削除しますか？`＋`[キャンセル] [削除]` が出る、(2) キャンセルで何も起きない、(3) 削除で消えて `削除しました。` が出る、(4) ヘッダー再タップ開閉が壊れていない。
Expected: すべて目視OK

- [ ] **Step 6: Commit**

```bash
git add app/library/page.tsx lib/library-ui.ts tests/library-ui.test.ts
git commit -m "feat(library): use ConfirmDialog for delete"
```

### Task 3: マップ配線（関連削除に初確認）

**Files:**
- Modify: `app/map/page.tsx:194-203, 337-343`

**Interfaces:**
- Consumes: Task 1 の `ConfirmDialog` props契約。
- Produces: なし。

- [ ] **Step 1: Rewire delete button to open dialog**

`confirmEdgeId: string | null` state を追加。削除ボタン押下は `void handleDeleteEdge(e.id)` 直接実行から `setConfirmEdgeId(e.id)` に変える。`ConfirmDialog` に `message="この関連を削除しますか？"` を渡す。`onConfirm` は `confirmEdgeId` が非nullのときのみ `void handleDeleteEdge(confirmEdgeId)` を実行し、その後 `setConfirmEdgeId(null)`（nullガード必須）。`onCancel` は `setConfirmEdgeId(null)` のみ。`handleDeleteEdge` 本体・通知文言は不変。

- [ ] **Step 2: Run tests and typecheck to verify it passes**

Run: `npm run typecheck`
Expected: PASS（エラーなし）

Run: `npm test`
Expected: PASS（回帰なし）

- [ ] **Step 3: Manual smoke（dev server）**

Run: `npm run dev`、マップ画面で関連の削除→`この関連を削除しますか？` ダイアログ、キャンセルで不変、削除で `関連を削除しました。`。
Expected: すべて目視OK

- [ ] **Step 4: Commit**

```bash
git add app/map/page.tsx
git commit -m "feat(map): confirm edge delete with dialog"
```

### Task 4: 設定配線（全削除をダイアログ化）

**Files:**
- Modify: `app/settings/page.tsx:340-353, 672-687`

**Interfaces:**
- Consumes: Task 1 の `ConfirmDialog` props契約。
- Produces: なし。

- [ ] **Step 1: Replace two-step button with dialog**

`confirmClear` state と `本当に全削除する`／`やめる` ボタンを撤去し、`confirmClearOpen: boolean` state を追加。全削除ボタン押下で `setConfirmClearOpen(true)`。`ConfirmDialog` に `message="すべてのデータを削除しますか？"`＋`confirmLabel="全削除する"` を渡す。`onConfirm` は従来の `handleClearAll` 本体（`clearAllData`＋`すべてのデータを削除しました。`）実行後に閉じる。`onCancel` は閉じるのみ。送信系・export/import は不変。

- [ ] **Step 2: Run tests and typecheck to verify it passes**

Run: `npm run typecheck`
Expected: PASS（エラーなし）

Run: `npm test`
Expected: PASS（回帰なし）

- [ ] **Step 3: Manual smoke（dev server）**

Run: `npm run dev`、設定画面で全削除→`すべてのデータを削除しますか？`＋`[キャンセル] [全削除する]`、キャンセルで不変（実削除は行わないこと）。
Expected: 目視OK（全削除の実行確認はしない）

- [ ] **Step 4: Commit**

```bash
git add app/settings/page.tsx
git commit -m "feat(settings): confirm clear-all with dialog"
```
