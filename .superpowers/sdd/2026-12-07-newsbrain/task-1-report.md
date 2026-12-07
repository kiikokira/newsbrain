# Task 1 report — 足場＋外殻ナビ

## What you implemented

Next.js 16.5.0 (App Router) + React 19 + TypeScript + Tailwind v3 + Lucide の外殻を構築。

- `components/Sidebar.tsx`: `getAppNav() -> {href,label,icon}[]` を公開。8件のhrefを順序どおりに返す（`/`、`/analyze`、`/library`、`/map`、`/review`、`/coach`、`/ask`、`/settings`、日本語ラベル＋Lucideアイコン）。`Sidebar` 本体はPC固定サイドバー＋スマホはハンバーガーでドロワー表示、`usePathname` で現在地ハイライト。
- `lib/env.ts`: `getEnv() -> {ollamaBaseUrl, ollamaModel, contextLen}` を公開。既定値は `http://127.0.0.1:11434` / `qwen3.5:4b` / `8192`。`OLLAMA_BASE_URL`・`OLLAMA_MODEL`・`CONTEXT_LEN`（各 `NEXT_PUBLIC_` 付きも可）で上書き可能。モデル名・URLの直書きはこのファイルの既定値のみ（grepで確認）。
- `components/ThemeProvider.tsx`: 自前ライト/ダーク切替（`dark` クラス＋`localStorage: newsbrain-theme`＋`prefers-color-scheme` 初期値）。`ThemeToggle` をPCヘッダーとスマホヘッダーの両方に配置。
- `app/layout.tsx`（`lang="ja"`、Sidebar＋ヘッダー＋`main` の3カラム構成）、`app/globals.css`（Tailwind＋ダーク対応ベース）、8ページ（`/`、`/analyze`、`/library`、`/map`、`/review`、`/coach`、`/ask`、`/settings`）は日本語の外殻のみ。ダミーのAI分析結果は作っていない。
- 設定画面は `getEnv()` の現在値を表示＋入力欄（保存の仕組みは後続タスク）。
- ビルド/テスト基盤: `package.json`（vitestはdevDependency）、`vitest.config.ts`（`@vitejs/plugin-react` でJSX変換）、`tailwind.config.ts`（`darkMode: "class"`）、`postcss.config.mjs`、`next.config.mjs`、`tsconfig.json`、`.gitignore`。ブラウザからOllamaを直接呼ぶコードはなし。

## What you tested and test results

- `npx vitest run tests/shell.test.ts`: 3 passed（8 hrefs順序、各項目のlabel/icon、getEnv既定値）
- `npx tsc --noEmit`: パス（出力なし）
- `npm run build`: 成功、全8ルート＋`/_not-found` が静的生成されることを確認

## TDD Evidence

RED（実装前、期待どおり失敗。モジュール未作成のため）:

```
npx vitest run tests/shell.test.ts
FAIL  tests/shell.test.ts [ tests/shell.test.ts ]
Error: Cannot find module '../components/Sidebar' imported from C:/newsbrain/tests/shell.test.ts
Test Files  1 failed (1)
```

GREEN（実装後）:

```
npx vitest run tests/shell.test.ts
Test Files  1 passed (1)
Tests  3 passed (3)
```

## Files changed

- 作成: `package.json`、`package-lock.json`、`tsconfig.json`、`next.config.mjs`、`tailwind.config.ts`、`postcss.config.mjs`、`vitest.config.ts`、`.gitignore`、`app/layout.tsx`、`app/globals.css`、`app/page.tsx`、`app/{analyze,library,map,review,coach,ask,settings}/page.tsx`、`components/Sidebar.tsx`、`components/ThemeProvider.tsx`、`lib/env.ts`、`tests/shell.test.ts`
- 追加修正: `components/Sidebar.tsx` にスマホヘッダーの `ThemeToggle` を追加

## Self-review findings

- モデル名・URLの直書きチェック: リテラル `qwen3.5:4b` / `127.0.0.1` は `lib/env.ts` の既定値とテストのアサーションのみ。アプリコードはすべて `getEnv()` 経由。
- 修正1件: 初版ではスマホヘッダーにテーマ切替がなく、モバイルでライト/ダークを変えられなかったため `ThemeToggle` を追加し、再検証（vitest＋tsc＋build）後に別コミットした。
- 仕様判断: briefに `contextLen` の既定値がなかったため `8192` を採用（env `CONTEXT_LEN` で変更可）。後続タスクで別値が必要なら `lib/env.ts` の定数1か所の変更で済む。
- `next build` が `tsconfig.json` を自動調整した（`jsx: react-jsx`、`target: ES2017` 等）。その後の再検証も全パス。

## Issues/concerns

- `vitest.config.ts` がCJS扱いのためViteからESM警告が出る（テスト自体は正常）。気になる場合は `.mts` 化等の対応を別途。
- `next-env.d.ts` は生成されていないが、`tsc --noEmit` と build が通っているため現状問題なし。
