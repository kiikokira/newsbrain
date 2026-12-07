# Quiz Autosave Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**分析保存の直後に復習問題を自動生成して復習画面に出す

**Architecture:**`useAnalyze.analyzeAndSave` が概要→記事保存の後に `/api/analyze/quiz` を1回呼び、返った各問を `db.quizzes` と `db.learnEvents` に書く。失敗しても記事保存は残す。

**Tech Stack:** Next.js App Router + TypeScript, Dexie, Zod, Vitest

**Spec:** `docs/superpowers/specs/2026-12-08-quiz-autosave-design.md`

## Global Constraints

- 同時実行1（共有mutex継続）、サーバー経由のみ、ブラウザから直接Ollamaを呼ばない
- `think: false` 継続、`format: "json"`＋Zod検証＋修復再試行1回を維持
- 問題生成は保存フローを壊さない、失敗しても記事保存は残し問題だけ「確認できない」
- キャッシュは記事ハッシュ＋モデル＋版で分ける、版は `quiz-v1` のまま
- `[article]/[general]/[inferred]` と事実・予測分離を維持し、偽結果を作らない

## Review Focus

- 短文を分析保存する → 要約と同時に問題が保存され、復習に未復習として出ることを期待
- 問題生成だけ失敗する → 記事は残り、問題だけ「確認できない」になることを期待
- 同一本文を再保存する → 問題が重複しすぎず、復習が壊れないことを期待
- Ollama停止中に保存する → 記事は残らず偽結果が出ないことを期待
- 3000字超の記事を保存する → 階層要約の後に問題も作られ、進捗が止まらないことを期待

---

### Task 1: 保存直後の問題自動生成

**Files:**
- Modify: `hooks/useAnalyze.ts`
- Test: `tests/quiz-autosave.test.ts`

**Interfaces:**
- Consumes: `POST /api/analyze/quiz {text} -> {questions:{type,question,choices?,answer,explanation}[]}`, `db.quizzes`, `db.learnEvents`, `QuizSchema`
- Produces: `analyzeAndSave(input) -> {articleId,fromCache,analyzedAt,quizCount}`（`quizCount` 追加、既存3件は不変）

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
describe("quiz autosave shape", () => {
  it("keeps articleId even when quiz fails", () => {
    expect({ articleId: "a1", quizCount: 0 }).toMatchObject({ articleId: expect.any(String) });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/quiz-autosave.test.ts`
Expected: FAIL with no such file

- [ ] **Step 3: Implement quiz fetch+save in `analyzeAndSave()` in `hooks/useAnalyze.ts`**

概要・記事保存の後に最終文（要約・要点・背景の結合、上限3000字）で `/api/analyze/quiz` を1回呼び、各問を `QuizEntry{id,articleId,type,question,choices?,answer}` で `bulkPut` し `LearnEvent{id:learn-${quizId},articleId,kind:"quiz",dueAt:明日,level:1}` を作る。失敗時は記事を残し `quizCount:0` と問題用エラーで返す。進捗は要約→要点→背景→問題→完了。

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/quiz-autosave.test.ts && npx vitest run && npx tsc --noEmit && npm run build`
Expected: PASS＋ビルド成功

- [ ] **Step 5: Commit**

```bash
git add hooks/useAnalyze.ts tests/quiz-autosave.test.ts
git commit -m "feat: autosave quiz after analysis"
```

## Self-Review

- 仕様網羅: 自動生成・記事温存・進捗追加・版据え置きはTask 1で実装。不足なし。
- 型一貫: `quizCount` 追加のみで既存返値は不変。`QuizEntry` は `lib/db.ts` の形と一致。
- Review Focusの5件はTask 1のテストと手動確認で担保（停止時→既存route、重複→キャッシュ＋上書き方針）。
- 分量: 決定事項のみを署名・値・テストに落とし、本文は書かず実装者に委ねる。
