# 復習1問ずつ表示 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 復習画面を期限到来分だけの1問ずつ表示（回答→結果→次へ、スキップあり）に変える。

**Architecture:** 採点・SRSは触らず、`lib/review-session.ts` にdue抽出と1問進行の純粋ロジックを切り出し、`app/review/page.tsx` はそのセッションを使って1件だけ描画する。セッションのdue順序は初回ロード時のスナップショットで固定し、採点後のdue変動で順序が崩れないようにする。

**Tech Stack:** Next.js 16.5.0 / React 19 / TypeScript 5.7 / Dexie 4 / Tailwind 3.4 / Vitest 5

**Spec:** `docs/superpowers/specs/2026-12-09-review-one-by-one-design.md`

## Global Constraints

- 対象は期限到来分（`復習のタイミングです`）のみを1問ずつ出し、期限前の先取りはしない。
- 流れは1問表示 → 回答して「回答する」 → 同じ場所に採点結果を表示 → 「次の問題へ」で次問へとする。
- 未回答のまま進める「あとで解く（スキップ）」あり、1周後にスキップ分だけ同順で再提示し、前戻りなしの一方向とする。
- 回答直後に自動で次問へ飛んで結果が読めないものは作らない。
- `handleAnswer / handleEssayAnswer`、SRS（`lib/srs`）、採点APIは触らない。
- 状態は `answers / results / grading` の `Record<quizId, ...>` を流用し、新規は `currentIndex + order(dueのみ) + skipped` 程度だけ足す。
- 既存のTailwind・ダーク対応・aria-labelを維持し、モバイルで1画面1問を優先する。
- リロードで途中位置はリセット可（永続化しない）。
- `/review/[quizId]` のようなルート分割・深リンク対応はしない。新規UIライブラリ導入はしない。

## Review Focus

- dueが0件のとき、クラッシュせず完了表示になり回答UIが出ないこと。→ Task 1 の空セッションテストで固定する。
- 1周目を全スキップしたとき、同順で2周目に入り詰まらずに完走できること。→ Task 1 の全スキップ周回テストで固定する。
- 2周目で再スキップを繰り返しても、回答すれば完了でき無限に残らないこと。→ Task 1 の2周目スキップ再投入テストで固定する。
- 回答済みIDへの二重回答・ staleなIDでの進行要求があっても、進捗が二重計上されないこと。→ Task 1 の冪等・不一致無視テストで固定する。
- 採点中（grading true）に連打・スキップしても二重採点・二重進行が起きないこと。→ Task 2 のボタンdisabled目視＋型検査で固定する。

---

### Task 1: セッション純粋ロジック

**Files:**
- Create: `lib/review-session.ts`
- Test: `tests/review-session.test.ts`

**Interfaces:**
- Consumes: 既存 `queue` 形 `{ quiz: { id: string }; due: boolean }[]`（`app/review/page.tsx:224-233` の `queue`）。
- Produces:
  - `buildDueIds(queue: Array<{ id: string; due: boolean }>): string[]`
  - `initSession(dueIds: string[]): ReviewSession`
  - `getCurrentId(session: ReviewSession): string | null`
  - `advanceAfterAnswer(session: ReviewSession, id: string): ReviewSession`
  - `advanceAfterSkip(session: ReviewSession, id: string): ReviewSession`
  - `isSessionComplete(session: ReviewSession): boolean`
  - `getProgress(session: ReviewSession): { answered: number; total: number; current: number; skippedPending: number }`
  - `interface ReviewSession { order: string[]; firstIndex: number; second: string[]; secondIndex: number; answered: string[]; skipped: string[] }`

- [ ] **Step 1: Write the failing test in `tests/review-session.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { buildDueIds, initSession, getCurrentId, advanceAfterAnswer, advanceAfterSkip, isSessionComplete, getProgress } from "../lib/review-session";

describe("review-session", () => {
  it("dueのみを順序維持で抽出する", () => {
    expect(buildDueIds([{ id: "q1", due: true }, { id: "q2", due: false }, { id: "q3", due: true }])).toEqual(["q1", "q3"]);
  });
  it("空は即完了で現在なし・進捗0", () => {
    const s = initSession([]);
    expect(getCurrentId(s)).toBe(null);
    expect(isSessionComplete(s)).toBe(true);
    expect(getProgress(s)).toEqual({ answered: 0, total: 0, current: 0, skippedPending: 0 });
  });
  it("回答で前に進み進捗が増える", () => {
    let s = initSession(["q1", "q2"]);
    expect(getCurrentId(s)).toBe("q1");
    s = advanceAfterAnswer(s, "q1");
    expect(getCurrentId(s)).toBe("q2");
    expect(getProgress(s)).toEqual({ answered: 1, total: 2, current: 2, skippedPending: 0 });
    s = advanceAfterAnswer(s, "q2");
    expect(isSessionComplete(s)).toBe(true);
    expect(getCurrentId(s)).toBe(null);
  });
  it("全スキップ後は同順で2周目に入る", () => {
    let s = initSession(["q1", "q2"]);
    s = advanceAfterSkip(s, "q1");
    s = advanceAfterSkip(s, "q2");
    expect(getCurrentId(s)).toBe("q1");
    s = advanceAfterAnswer(s, "q1");
    expect(getCurrentId(s)).toBe("q2");
  });
  it("2周目のスキップは末尾に回り回答で完了できる", () => {
    let s = initSession(["a", "b"]);
    s = advanceAfterSkip(s, "a");
    s = advanceAfterAnswer(s, "b");
    expect(getCurrentId(s)).toBe("a");
    s = advanceAfterSkip(s, "a");
    expect(getCurrentId(s)).toBe("a");
    s = advanceAfterAnswer(s, "a");
    expect(isSessionComplete(s)).toBe(true);
  });
  it("不一致ID・二重回答は無視して二重計上しない", () => {
    let s = initSession(["q1", "q2"]);
    const before = s;
    s = advanceAfterAnswer(s, "q2");
    expect(getCurrentId(s)).toBe("q1");
    expect(s.answered).toEqual([]);
    s = advanceAfterAnswer(s, "q1");
    s = advanceAfterAnswer(s, "q1");
    expect(s.answered).toEqual(["q1"]);
    expect(before.order).toEqual(["q1", "q2"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/review-session.test.ts`
Expected: FAIL with "Failed to resolve import ../lib/review-session" (file not yet exists)

- [ ] **Step 3: Implement pure logic in `lib/review-session.ts`**

Implement `ReviewSession` と上記7関数を不変更新（スプレッドで新オブジェクト、入力は変更しない）で作る。振る舞い：`buildDueIds` は `due===true` のみ順序維持。`getCurrentId` は `firstIndex < order.length` なら `order[firstIndex]`、そうでなく `secondIndex < second.length` なら `second[secondIndex]`、 else `null`。`advanceAfterAnswer` は `id !== getCurrentId` なら同一内容のまま返し、一致時のみ `answered+[id]` して第1周なら `firstIndex+1`（ちょうど `order.length` に達したら `second=[...skipped]` を確定）、第2周なら `secondIndex+1` する。`advanceAfterSkip` は不一致なら何もせず、第1周なら `skipped+[id]`・`firstIndex+1`（末尾到達で同上 `second` 確定）、第2周なら `second` から現在位置を除去して末尾に `[id]` を追加し `secondIndex` は据え置き（次要素が繰り上がる）とする。`isSessionComplete` は `order.length===0` または `order` の全IDが `answered` に含まれるとき true。`getProgress` は `{ answered: answered.length, total: order.length, current: total===0?0:Math.min(answered.length+1,total), skippedPending: firstIndex<order.length?skipped.length:second.length-secondIndex }`。

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/review-session.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add lib/review-session.ts tests/review-session.test.ts
git commit -m "feat: add review one-by-one session logic"
```

### Task 2: 復習ページの1問ずつUI配線

**Files:**
- Modify: `app/review/page.tsx`
- Test: `tests/review-session.test.ts`（回帰・変更なしで実行のみ）

**Interfaces:**
- Consumes: Task 1 の `buildDueIds, initSession, getCurrentId, advanceAfterAnswer, advanceAfterSkip, isSessionComplete, getProgress`（シグネチャ厳守）、既存の `answers / results / grading / handleAnswer`（採点本体は変更禁止）。
- Produces: 単一表示の復習セッションUI（`dueIds` スナップショット、`session` state、進捗バー、完了・空画面）。後続タスクなし。

- [ ] **Step 1: Wire single-question session UI in `app/review/page.tsx`**

既存の `queue`（dueソート済み）から `dueIds = buildDueIds(queue.map(({quiz,due})=>({id:quiz.id,due})))` を `useMemo` で作り、`const [session,setSession] = useState<ReviewSession|null>(null)` を持ち、ローディング完了後に未初期化なら `initSession(dueIds)` を1回だけ入れる（採点後のdue変動で作り直さない＝スナップショット固定）。`currentId = session ? getCurrentId(session) : null`、`current = queue.find(q=>q.quiz.id===currentId)` の1件だけ既存カードJSX（バッジ・記事タイトル・問題文・○×/4択/記述/小論文入力・回答ボタン・結果カード）を流用して描画し、`ul` 全件mapはやめる。回答前は「回答する」（既存 `handleAnswer` 呼び出しのみでセッションは進めない）＋「あとで解く」（即 `advanceAfterSkip`、grading中・結果ありではdisabled）。回答後（`results[currentId]` あり）は結果カード＋「次の問題へ」（クリックで `advanceAfterAnswer(s,quiz.id)` を1回だけ行い、回答再実行しない、grading中disabled）。上部に既存サマリを残したまま `N / M問目`＋簡易プログレスバー（`getProgress` 値、Tailwind既存色）＋スキップ残数を出す。`isSessionComplete` trueで完了画面（見出し「今日の復習は完了です」＋正答数/次回目安の要点のみ、文言は既存流用）、`dueIds.length===0` で空画面（「今日の復習は完了です／期限前のカードはありません」＋既存の空文言「まだ復習カードがありません…」の出し分け維持）にする。既存のclass・dark・aria-labelは変えない。

- [ ] **Step 2: Run typecheck**

Run: `npm run typecheck`
Expected: PASS with no errors

- [ ] **Step 3: Run regression tests**

Run: `npm test -- tests/review-session.test.ts tests/srs.test.ts`
Expected: PASS

- [ ] **Step 4: Verify no full-list rendering remains**

Run: `npm run build`
Expected: PASS（ビルド成功）。加えて目視：`app/review/page.tsx` に `queue.map` による全件 `<li` 描画が残っていないこと。

- [ ] **Step 5: Commit**

```bash
git add app/review/page.tsx
git commit -m "feat: show review cards one by one with skip"
```
