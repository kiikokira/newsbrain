# Task 4 brief — 分析パイプライン核（概要・要点・背景）

**Files:**
- Create: `app/api/analyze/overview/route.ts`, `lib/chunk.ts`, `lib/cache.ts`, `lib/prompts.ts`, `lib/schemas.ts`, `hooks/useAnalyze.ts`
- Test: `tests/analyze.test.ts`

**Interfaces:**
- Consumes: `POST /api/ollama/chat` from Task 2 (lib/ollama-server経由)
- Produces: `POST /api/analyze/overview {text,model?,signal?} -> {summary,points[3-5],background,provenance[]}`, `chunkText(t:string):string[]`, `cacheGet/set()` in lib/cache.ts, OverviewSchema in lib/schemas.ts

Global Constraints:
- AIは同時実行1、段階実行、1500〜2000字分割、前方chunk優先、記事ハッシュ＋モデル＋promptVersionで24hキャッシュ、事実/背景/推測ラベル必須、不明は「確認できない」
- JSONはOllama `format:"json"`＋Zod検証、崩れたら再試行1回
- Ollama停止時は指定文言のみで偽結果なし、ブラウザから直接Ollamaを呼ばない
- context既定8192可変、入出力トークン上限

Steps per plan with exact test (chunk splits 5000 chars, OverviewSchema rejects {}).
Verify `npx vitest run tests/analyze.test.ts && npx tsc --noEmit`, commit `feat: staged overview analysis`.

Notes:
- lib/ollama.ts はクライアント安全、lib/ollama-server.ts がサーバー専用。分析routeは server-onlyで ollama-server経由のみ。
- キャッシュはインメモリ＋キーにhash+model+version。hashArticleは既存があれば再利用、なければ sha256。
- BASE: e6b33fc5f8f19032cb4d680ae0cc40b06724a330
