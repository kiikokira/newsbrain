# 抜粋ブツ切り解消 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 抜粋が文途中で切れて見えないよう文境界で区切り、上限超えだけ省略明示する。

**Architecture:** クライアント安全な共有ヘルパー `lib/excerpt.ts` に逐次カーソル切断を集約し、`lib/cache.ts` と `lib/fetchArticle.ts` は委譲だけにする。UI2画面は共通文言の注記を追加するのみ。

**Tech Stack:** TypeScript, Next.js App Router, Zod (ArticleSchema), Dexie (IndexedDB), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-excerpt-sentence-boundary-design.md`

## Global Constraints

- `EXCERPT_CHARS=500`、`EXCERPT_COUNT=3` は変更なし（上限1500字維持）。
- 「全文は保持しない」方針維持。全文カラムを追加しない。
- `ArticleSchema` 変更は任意フィールド1件追加のみ。既存データ・export/import互換を壊さない。
- 省略注記は元テキストが上限超えのときだけ表示。短文では出さない。
- `/analyze` と `/library` の注記文言を統一する。
- スマホ下部ナビ重なり対応 `app/layout.tsx` の `pb-24` を維持・縮小しない。

## Review Focus

- 区切り文字が一切ない長文（例: `あ` 1200字連続）が硬切り＋`…`で3件以内に収まりクラッシュしない。→ Task 1 のテストが pin する。
- ちょうど1500字・1501字境界で注記の有無が正しい（1500以下は注記なし）。→ Task 3 のテストが pin する。
- 既存の3件以下・任意字段なし記事データが新検証でも有効でUIが字数なし注記に落ちる。→ Task 3 のテストが pin する。
- `。！？!?\n` 混在文で最後の区切りまで戻り文途中終わりにならない。→ Task 1 のテストが pin する。
- 3件連結が元文先頭の連続部分と一致し重複・欠落がない。→ Task 1 のテストが pin する。

---

### Task 1: 文境界ヘルパー `lib/excerpt.ts` を作る

**Files:**
- Create: `lib/excerpt.ts`
- Test: `tests/excerpt.test.ts`

**Interfaces:**
- Consumes: なし（新規。既存 `app/api/analyze/overview/route.ts:64-77` の区切り思想 `["。", "！", "？", "\n"]` を拡張するのみで直接 import しない）。
- Produces: `buildSentenceExcerpts(text: string, chars?: number, count?: number) => string[]`, `isExcerptTruncated(originalText: string, excerpts: string[]) => boolean`。後続 Task 2・3 がこの署名だけを使う。

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { buildSentenceExcerpts, isExcerptTruncated } from "../lib/excerpt";

describe("excerpt sentence boundary", () => {
  it("文末まで戻して区切り文途中終わりにしない", () => {
    const head = "あ".repeat(480) + "。";
    const rest = "い".repeat(600) + "。う".repeat(200);
    const ex = buildSentenceExcerpts(head + rest, 500, 3);
    expect(ex[0]?.endsWith("。")).toBe(true);
    expect(ex.join("").length).toBeLessThanOrEqual(1500);
  });
  it("区切りなし長文は硬切り＋…で収める", () => {
    const ex = buildSentenceExcerpts("あ".repeat(1200), 500, 3);
    expect(ex).toHaveLength(3);
    expect(ex.every((e) => e.length <= 501)).toBe(true);
  });
  it("短文はそのまま1件で切断なしを返す", () => {
    expect(buildSentenceExcerpts("短い本文")).toEqual(["短い本文"]);
    expect(isExcerptTruncated("短い本文", ["短い本文"])).toBe(false);
  });
  it("上限超えを検出できる", () => {
    const text = "あ".repeat(400) + "。" + "い".repeat(1300);
    const ex = buildSentenceExcerpts(text, 500, 3);
    expect(isExcerptTruncated(text, ex)).toBe(true);
  });
  it("連結が元文先頭の連続部分と一致する", () => {
    const text = "あ".repeat(480) + "。" + "い".repeat(480) + "。" + "う".repeat(800);
    const ex = buildSentenceExcerpts(text, 500, 3);
    const norm = text.replace(/\s+/g, " ").trim();
    expect(norm.startsWith(ex.join(""))).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/excerpt.test.ts`
Expected: FAIL with "Cannot find module '../lib/excerpt'".

- [ ] **Step 3: Implement `lib/excerpt.ts`**

逐次カーソル方式：正規化（`\s+`→半角1・trim）→ `cursor` から最大 `chars` 取り直前文末区切り `["。", "！", "？", "!", "?", "\n"]` まで戻す（見つからず硬切り時のみ末尾 `…` 1字追加・501字まで許容）。最小ガード200字：区切りが `cursor+200` 未満なら硬切り。`cursor` を切位置へ進め最大 `count` 件。`isExcerptTruncated` は正規化原文長＞連結長で判定。

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/excerpt.test.ts tests/dedupe.test.ts`
Expected: PASS（既存 dedupe を壊さない）。

- [ ] **Step 5: Commit**

```bash
git add lib/excerpt.ts tests/excerpt.test.ts
git commit -m "feat: add sentence-boundary excerpt helper"
```

### Task 2: 既存切断2か所をヘルパー委譲にする

**Files:**
- Modify: `lib/cache.ts:133-147`
- Modify: `lib/fetchArticle.ts:182-187`
- Test: `tests/dedupe.test.ts`, `tests/ssrf.test.ts`（既存のみ・新規ファイルなし）

**Interfaces:**
- Consumes: Task 1 の `buildSentenceExcerpts(text, chars?, count?) => string[]`。`EXCERPT_CHARS`・`EXCERPT_COUNT` 定数値は維持し引数に渡すだけ。
- Produces: `buildExcerpts(text: string, chars?: number, count?: number) => string[]`（署名不変・挙動のみ文境界化）、`extractArticle(html: string, baseUrl: string) => FetchedArticle`（署名不変・`excerpt` が文境界化）。Task 3 はこの不変署名を使う。

- [ ] **Step 1: Write the failing test**

既存テストに1 assert 追加ではなく一時確認用テストを書く：

```ts
import { it, expect } from "vitest";
import { buildExcerpts } from "../lib/cache";
it("buildExcerptsが文途中で終わらない", () => {
  const text = "あ".repeat(490) + "。" + "い".repeat(600);
  const ex = buildExcerpts(text);
  expect(ex[0]?.endsWith("。")).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/dedupe.test.ts`
Expected: 現行 `buildExcerpts` は490字で硬切りする想定なら該当 assert が FAIL（通る場合は Task 1 委譲未実施の証跡として記録し次へ）。

- [ ] **Step 3: Implement delegation in `lib/cache.ts` and `lib/fetchArticle.ts`**

`lib/cache.ts` の `buildExcerpts` 本体を `buildSentenceExcerpts(text, chars, count)` への委譲に置換（正規化重複なし）。`lib/fetchArticle.ts` の `extractArticle` 内 for-slice を `buildSentenceExcerpts(normalized, EXCERPT_CHARS, EXCERPT_COUNT)` に置換。定数・export 名は不変。

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/dedupe.test.ts tests/ssrf.test.ts tests/excerpt.test.ts`
Expected: PASS。`EXCERPT_CHARS=500`・`EXCERPT_COUNT=3` の定数テスト含め全緑。

- [ ] **Step 5: Commit**

```bash
git add lib/cache.ts lib/fetchArticle.ts
git commit -m "refactor: delegate excerpt splitting to sentence-boundary helper"
```

### Task 3: 省略注記＋元記事リンク＋任意総字数を受け渡す

**Files:**
- Modify: `lib/validate.ts:19-35`
- Modify: `lib/repo/articles.ts:18-35,66-83`
- Modify: `hooks/useAnalyze.ts:402-443`
- Modify: `app/analyze/page.tsx:41-48,97-120,350-362`
- Modify: `app/library/page.tsx:282-300`
- Test: `tests/article-schema.test.ts`（新規・任意字段互換用）

**Interfaces:**
- Consumes: Task 2 の `buildExcerpts`／`isExcerptTruncated`。`FetchedMeta.chars`（取得済み総字数）と入力 `text` 長。
- Produces: UI注記（両画面統一文言）。他タスク依存なしの最終 deliverable。

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { ArticleSchema } from "../lib/validate";
describe("article excerpt total (optional)", () => {
  it("任意字段なしの旧データも有効", () => {
    const base: Record<string, unknown> = {
      id: "a1", title: "t", savedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), category: "その他", excerpt: ["短い本文"],
    };
    expect(ArticleSchema.safeParse(base).success).toBe(true);
  });
  it("任意総字数つきも有効", () => {
    const base: Record<string, unknown> = {
      id: "a1", title: "t", savedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), category: "その他",
      excerpt: ["短い本文"], excerptTotalChars: 2500,
    };
    expect(ArticleSchema.safeParse(base).success).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/article-schema.test.ts`
Expected: FAIL（`excerptTotalChars` 不明キー扱い又はファイル不存在）。

- [ ] **Step 3: Implement schema + plumbing + UI note**

`ArticleSchema` に `excerptTotalChars: z.number().int().nonnegative().optional()` を追加。`SaveArticleInput` に同任意字段、`saveArticle` は透過保存。`analyzeAndSave` で `excerpt: buildExcerpts(text)` と同時に総字数（`flat.length` 又は `meta.chars`）を渡す。`app/analyze/page.tsx` は `handleFetch` の `meta.chars` を `analyzeAndSave` へ渡し、保存済み抜粋末尾に `isExcerptTruncated` 真のときだけ注記「抜粋ここまで（以下省略）。続きは元記事でお読みください。」＋全◯字（あるとき）＋サイト・URL・公開日リンクを表示。`app/library/page.tsx` も同一文言・同一条件で表示（既存サイト・URL行と重複させず注記1行に集約）。

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/article-schema.test.ts tests/excerpt.test.ts tests/dedupe.test.ts tests/ssrf.test.ts`
Expected: PASS。続けて `npm run typecheck` が PASS。

- [ ] **Step 5: Commit**

```bash
git add lib/validate.ts lib/repo/articles.ts hooks/useAnalyze.ts app/analyze/page.tsx app/library/page.tsx tests/article-schema.test.ts
git commit -m "feat: show sentence-boundary excerpts with omission note"
```
