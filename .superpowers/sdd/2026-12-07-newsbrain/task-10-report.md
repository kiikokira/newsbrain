# Task 10 report — 質問・コーチ・ホーム提案

Status: done (committed on top of BASE c3eb680).

## Commits

- `37bfe92` feat: ask coach home (parent: `c3eb680` feat: knowledge map)
- Files: `lib/retrieve.ts` (new), `tests/retrieve.test.ts` (new),
  `app/api/analyze/ask/route.ts` (new), `app/api/analyze/coach/route.ts` (new),
  `app/ask/page.tsx`, `app/coach/page.tsx`, `app/page.tsx`,
  `lib/prompts.ts` (ASK/COACH prompts added; GRADE export preserved)

## Test summary

- `npx vitest run tests/retrieve.test.ts` → 10/10 pass (TDD: red confirmed
  missing-module failure before implementing `lib/retrieve.ts`).
- `npx vitest run` → 11 files, 99/99 pass (no regressions in prior 89).
- `npm run build` → pass (Next.js 16.5 Turbopack; 23 routes; new
  `/api/analyze/ask`, `/api/analyze/coach`, `/ask`, `/coach`, `/` listed).
- `npx tsc --noEmit` → clean.
- One build breakage fixed during work: prompt insertion had dropped the
  `GRADE_PROMPT_VERSION` export; restored and rebuild passes.

## Design / concerns

- `retrieve(articles, query, limit=5)`: pure, client-safe; keyword
  (title×3/summary×2/excerpt・memo×1) + category (+2) + recency tiebreak
  (savedAt desc). No embeddings, no external search. Limit clamped 1–5;
  empty query → newest-first; no match → `[]`. Helpers: `todayPicks` (max 3),
  `countByCategory`, `toGroundedContext`, `tokenizeQuery`.
- `POST /api/analyze/ask {q, docs[≤5]}` → `{answer, usedIds[]}`: client picks
  grounded docs via `retrieve()` from Dexie and sends summaries only; server
  answers from that context via Ollama JSON (+1 retry, 24h cache). No docs →
  guidance message (no fake external search). Ollama down → 502 fixed message.
- `POST /api/analyze/coach {stats, docs[≤5]}` → `{suggestions[≤3]}`: Ollama
  first; on `OllamaChatError` falls back to stats-derived guidance
  (due/accuracy/weak/empty-library; no article-content fabrication) with
  `fallback: true` + message.
- Home (`app/page.tsx`, client): counts, due cards, recent 5, history 5,
  per-category counts, `todayPicks` ≤3; zero-article first-run guidance.
- No concerns blocking merge; coach fallback path (not AI success path) is
  what offline users will see — acceptable per brief (不足時は追加案内).
