# Task 5 brief — 用語・影響・展望・問題生成

**Files:**
- Create: `app/api/analyze/terms/route.ts`, `app/api/analyze/impacts/route.ts`, `app/api/analyze/outlook/route.ts`, `app/api/analyze/quiz/route.ts`
- Extend: `lib/schemas.ts` (TermSchema, QuizSchema + others), `lib/prompts.ts`, `lib/cache.ts` reuse
- Test: `tests/analyze2.test.ts`

**Interfaces:**
- Consumes: OverviewSchema, cacheGet/set, chatOllama (lib/ollama-server) from Task 4
- Produces: `POST /api/analyze/terms {term,level}`, `POST /api/analyze/impacts`, `POST /api/analyze/outlook {facts[],predictions[]}`, `POST /api/analyze/quiz`

Global: 影響は社会/経済/技術/国際/日本の5視点で無関係省略、展望facts/predictions分離、問題は各型1問以上、用語レベル初級/中級/上級で当該用語のみ再生成、JSON崩れ再試行、不明「確認できない」、直接Ollama禁止（chatOllama経由）、同時1

Steps: exact test in plan (Term valid, Quiz rejects {}). Verify vitest + tsc, commit `feat: terms impacts outlook quiz`.

Notes: real zodを使うこと。段階実行・mutex・キャッシュはTask4踏襲。BASE 8cea02a
