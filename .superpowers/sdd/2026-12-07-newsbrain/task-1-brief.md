# Task 1 brief — 足場＋外殻ナビ

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.mjs`, `tailwind.config.ts`, `app/layout.tsx`, `app/globals.css`, `app/page.tsx`, `app/analyze/page.tsx`, `app/library/page.tsx`, `app/map/page.tsx`, `app/review/page.tsx`, `app/coach/page.tsx`, `app/ask/page.tsx`, `app/settings/page.tsx`, `components/Sidebar.tsx`, `components/ThemeProvider.tsx`, `lib/env.ts`
- Test: `tests/shell.test.ts`

**Interfaces:**
- Consumes: なし
- Produces: `getAppNav() -> {href,label,icon}[]` in `components/Sidebar.tsx`、`getEnv() -> {ollamaBaseUrl,ollamaModel,contextLen}` in `lib/env.ts`

Global Constraints (verbatim):
- `OLLAMA_BASE_URL=http://127.0.0.1:11434` を既定としenv＋設定画面で変更可、`OLLAMA_MODEL=qwen3.5:4b` を既定とし直書き禁止
- ブラウザから直接Ollamaを呼ばない、必ずNext.jsサーバー経由、APIキー不要
- 全表示日本語、PC左サイドバー＋スマホハンバーガー、ライト/ダーク対応

Steps:
- [ ] Step 1: Write the failing test (tests/shell.test.ts exactly as in plan: 8 hrefs ["/","/analyze","/library","/map","/review","/coach","/ask","/settings"], getEnv defaults above)
- [ ] Step 2: Run `npx vitest run tests/shell.test.ts` expecting FAIL
- [ ] Step 3: Implement scaffold (App Router＋TS＋Tailwind＋Lucide＋自前dark切替、Sidebar PC固定・スマホハンバーガー、日本語ラベル)
- [ ] Step 4: Run `npx vitest run tests/shell.test.ts && npx tsc --noEmit && npm run build` expecting PASS
- [ ] Step 5: Commit `feat: scaffold newsbrain shell and nav`

Notes from controller:
- Next.js latest stableを確認し手構成してよい（create-next-app相当）。Tailwind v4系なら postcss設定ではなくCSSベースでよいが、ビルドが通る構成を選ぶこと。
- vitestをdevDependencyに入れること。`getAppNav` と `getEnv` のシグネチャはテストが正とする。
- 全文日本語UI。ダミーのAI分析結果は作らない（外殻のみ）。
