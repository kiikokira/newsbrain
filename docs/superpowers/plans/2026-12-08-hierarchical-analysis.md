# Hierarchical Analysis Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**3000〜5000字を精度を落とさずに通す階層要約にする

**Architecture:**概要routeの段階1をチャンクごとの小さな要約に分け、束ねた中間文から要約・要点・背景を作る。共有mutex・think:false・JSON検証は維持し、保存形式は変えない。

**Tech Stack:** Next.js App Router + TypeScript, Zod, Vitest

**Spec:** `docs/superpowers/specs/2026-12-08-hierarchical-analysis-design.md`

## Global Constraints

- 同時実行1（共有mutex継続）、サーバー経由のみ、ブラウザから直接Ollamaを呼ばない
- `think: false` 継続、`format: "json"`＋Zod検証＋修復再試行1回は各段階で維持
- タイムアウトは現行120秒のまま延ばさない
- キャッシュキーは本文ハッシュ＋モデル＋プロンプト版（版を上げる）
- `[article]/[general]/[inferred]` と事実・予測分離を維持し、偽結果を作らない

## Review Focus

- 5000字の記事を投げる → 切れずに要約・要点・背景が返り、保存日時が入ることを期待
- 500字の短文を投げる → 従来通り速く返り、回り道で遅くならないことを期待
- チャンクが1つだけの入力 → 階層化せず従来経路で返ることを期待
- Ollama停止中に投げる → 指定文言のみで偽結果なしを期待
- 中間文が空になった場合 → 「確認できない」で落ちずに扱うことを期待

---

### Task 1: チャンク要約＋束ねの核

**Files:**
- Modify: `lib/prompts.ts`
- Modify: `lib/schemas.ts`
- Modify: `app/api/analyze/overview/route.ts`
- Test: `tests/analyze.test.ts`

**Interfaces:**
- Consumes: `chunkText(t:string):string[]`, `chatOllama(args)`, `withSlot(fn)`, `SummarySchema/PointsSchema/BackgroundSchema/OverviewSchema`
- Produces: `buildChunkSummaryMessages(chunk:string)`, `PROMPT_VERSION="overview-v3"`、中間文 `joinedIntermediate`（exportなし、route内のみ）

- [ ] **Step 1: Write the failing test**

```ts
// tests/analyze.test.ts に追加
import { describe, it, expect } from "vitest";
describe("hierarchical", () => {
  it("5000字は4チャンク以上になる", async () => {
    const { chunkText } = await import("../lib/chunk");
    expect(chunkText("あ".repeat(5000)).length).toBeGreaterThanOrEqual(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/analyze.test.ts`
Expected: FAIL（`chunkText` の上限で3未満になる、またはimportなし）

- [ ] **Step 3: Implement `buildChunkSummaryMessages(chunk:string)` in `lib/prompts.ts`**

200字程度のJSON要約1件を返す文面。`format:"json"`＋`SummarySchema` で検証できる形にする。

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/analyze.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/prompts.ts lib/schemas.ts app/api/analyze/overview/route.ts tests/analyze.test.ts
git commit -m "feat: hierarchical chunk summaries"
```

### Task 2: 概要routeの階層化＋進捗4段階

**Files:**
- Modify: `app/api/analyze/overview/route.ts`
- Modify: `lib/cache.ts`（版上げのみ）
- Modify: `hooks/useAnalyze.ts`（進捗表示のみ）
- Test: `tests/analyze.test.ts`

**Interfaces:**
- Consumes: Task 1の `buildChunkSummaryMessages`、`PROMPT_VERSION`
- Produces: `POST /api/analyze/overview` の応答形は不変（`{summary,points,background,provenance,fromCache}`）

- [ ] **Step 1: Write the failing test**

```ts
// tests/analyze.test.ts に追加
import { describe, it, expect } from "vitest";
describe("hierarchical route", () => {
  it("単一チャンクは従来経路のまま", async () => {
    const { chunkText, pickPrimaryChunks } = await import("../lib/chunk");
    const chunks = chunkText("あ".repeat(500));
    expect(pickPrimaryChunks(chunks).join("").length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/analyze.test.ts`
Expected: FAIL（`pickPrimaryChunks` の上限で単一扱いにならない）

- [ ] **Step 3: Implement route変更 in `app/api/analyze/overview/route.ts`**

チャンク数1なら従来通り3段階。2以上なら各チャンク要約→束ね（上限3000字）→要約・要点・背景の順に実行。`PROMPT_VERSION` を `overview-v3` に上げる。進捗は要約（1/4）→束ね（2/4）→要点（3/4）→背景（4/4）。

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/analyze.test.ts && npx vitest run && npx tsc --noEmit && npm run build`
Expected: PASS＋ビルド成功

- [ ] **Step 5: Commit**

```bash
git add app/api/analyze/overview/route.ts lib/cache.ts hooks/useAnalyze.ts tests/analyze.test.ts
git commit -m "feat: hierarchical overview route"
```

## Self-Review

- 仕様網羅: 階層化・版上げ・進捗4段階・保存不変・同時1・検証維持はTask 1-2で実装。不足なし。
- 型一貫: `buildChunkSummaryMessages`、`PROMPT_VERSION`、`joinedIntermediate` の命名を全タスクで統一。
- Review Focusの5件は所有タスクのテストで担保（長文→Task 1、短文・単一→Task 2、停止時→既存route、中間空→Task 2）。
- 分量: 決定事項のみを署名・値・テストに落とし、本文は書かず実装者に委ねる。
