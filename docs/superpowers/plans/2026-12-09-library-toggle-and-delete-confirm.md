# ライブラリのトグルで閉じる＋削除2度押し確認 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ライブラリ一覧のヘッダー再タップで詳細を閉じ、削除は行内2度押し確認にする。

**Architecture:** `app/library/page.tsx` の振る舞い変更のみ。テスト可能な純粋関数を `lib/library-ui.ts` に切り出し、ページはそれを使う薄い配線にする。

**Tech Stack:** Next.js 16 + React 19, TypeScript, Tailwind, Dexie（データ層は不変）, vitest 5

**Spec:** `docs/superpowers/specs/2026-12-09-library-toggle-and-delete-confirm-design.md`

## Global Constraints
- 対象は `app/library/page.tsx` 中心。`lib/repo/articles` の `deleteArticle` 等のデータ層は触らない。
- 既存のTailwind・ダーク対応・aria-labelを維持。スマホで一覧行に収まることを優先。
- 通知文言（`削除しました。`／`削除できませんでした。`）は変えない。
- モーダル確認画面は作らない。`window.confirm` は残さない。画面外タップで閉じる・一括削除・Undoは対象外。新規UIライブラリ導入はしない。

## Review Focus
- 同じ行の再タップで閉じること（違う行に切り替わらない）。→ Task 1 の `returns null when tapping the open row` がピン留め。
- 違う行タップでそちらに切り替わること（閉じたままにならない）。→ Task 1 の `switches to the other row` がピン留め。
- お気に入り★押下で開閉が変わらないこと。→ Task 1 Step 4 の配線（`handleToggleFav` 不変＋ヘッダーボタンのみ変更）の目視と手動スモークで確認。
- 「いいえ」で削除されず元に戻ること。→ Task 2 配線の目視＋手動スモーク（確認状態の解除のみで `deleteArticle` を呼ばない）で確認。
- 確認中に別行の削除を押すと対象が切り替わり誤削除しないこと。→ Task 2 の `switches confirm to the other row`＋`detects confirming row only` がピン留め（行ごとの条件描画と併用）。

---

### Task 1: トグル開閉ヘルパー＋一覧ヘッダー配線

**Files:**
- Create: `lib/library-ui.ts`
- Modify: `app/library/page.tsx:69-85`
- Test: `tests/library-ui.test.ts`

**Interfaces:**
- Consumes: なし（新規純粋関数のみ）。
- Produces:
  - `export function toggleSelectedId(selectedId: string | null, id: string): string | null`
  - Task 2 が同じファイルに追記する前提。

- [ ] **Step 1: Write the failing test**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/library-ui.test.ts`
Expected: FAIL with "Failed to resolve import ../lib/library-ui" または "toggleSelectedId is not a function"

- [ ] **Step 3: Implement `toggleSelectedId(selectedId: string | null, id: string): string | null` in `lib/library-ui.ts`**

同値なら `null`、違えば `id` を返すだけ。

- [ ] **Step 4: Wire header button in `app/library/page.tsx`**

`openDetail(id)` の呼び出し側を変更：`selectedId === a.id` なら `setDetail(null); setSelectedId(null); setKnowledge(null);` で閉じる。そうでなければ従来通り `void openDetail(a.id)`。`handleToggleFav` と削除ボタンは触らない。詳細下部の「閉じる」ボタンは残す。

- [ ] **Step 5: Run tests and typecheck to verify it passes**

Run: `npx vitest run tests/library-ui.test.ts`
Expected: PASS

Run: `npm run typecheck`
Expected: PASS（エラーなし）

- [ ] **Step 6: Commit**

```bash
git add lib/library-ui.ts tests/library-ui.test.ts app/library/page.tsx
git commit -m "feat(library): toggle detail on header re-tap"
```

### Task 2: 削除2度押し確認（`window.confirm` 撤去）

**Files:**
- Modify: `lib/library-ui.ts`
- Modify: `app/library/page.tsx:97-111, 269-275`
- Test: `tests/library-ui.test.ts`

**Interfaces:**
- Consumes:
  - `toggleSelectedId` from Task 1（同ファイル、変更しない）。
- Produces:
  - `export function nextPendingDeleteId(pendingId: string | null, id: string): string`
  - `export function isConfirmingDelete(pendingId: string | null, id: string): boolean`
  - ページ側の状態名：`pendingDeleteId: string | null`

- [ ] **Step 1: Write the failing test（既存ファイルに追記）**

```ts
import { nextPendingDeleteId, isConfirmingDelete } from "../lib/library-ui";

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/library-ui.test.ts`
Expected: FAIL with "nextPendingDeleteId is not a function" 等

- [ ] **Step 3: Implement in `lib/library-ui.ts`**

```ts
export function nextPendingDeleteId(_pendingId: string | null, id: string): string {
  return id;
}
export function isConfirmingDelete(pendingId: string | null, id: string): boolean {
  return pendingId === id;
}
```

- [ ] **Step 4: Rewire delete UI in `app/library/page.tsx`**

- `handleDelete` から `window.confirm` 行を削除し、`setPendingDeleteId(null)` を成功時と失敗時（および削除後に詳細を閉じる処理）に足す。
- `const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);` を追加。
- 削除ボタン描画を条件分岐に：`isConfirmingDelete(pendingDeleteId, a.id)` が true なら `本当に削除しますか？ [はい] [いいえ]`（`はい` は `void handleDelete(a.id)`、`いいえ` は `setPendingDeleteId(null)`、aria-label 付き）。false なら従来の `削除` ボタンで `onClick={() => setPendingDeleteId(nextPendingDeleteId(pendingDeleteId, a.id))}`。
- 既存の通知文言・お気に入り・トグル動作は変えない。Tailwind＋ダーク対応の既存クラスを流用する。

- [ ] **Step 5: Run tests and typecheck to verify it passes**

Run: `npx vitest run tests/library-ui.test.ts`
Expected: PASS

Run: `npm run typecheck`
Expected: PASS（エラーなし）

Run: `npm test`
Expected: PASS（既存全テストに回帰なし）

- [ ] **Step 6: Commit**

```bash
git add lib/library-ui.ts tests/library-ui.test.ts app/library/page.tsx
git commit -m "feat(library): inline two-step delete confirm"
```
