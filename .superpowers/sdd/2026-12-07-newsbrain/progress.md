# SDD ledger — plan: C:\newsbrain\docs\superpowers\plans\2026-12-07-newsbrain.md

- BASE initial: 1f4e675d5a6bb551005a0a74b249348ffec39501
- Spec: C:\newsbrain\docs\superpowers\specs\2026-12-07-newsbrain-design.md (reachable, authority)
- Worktree: C:\newsbrain (fresh git repo, main, local only)

## Preflight scan (2026-12-07)

| Tasks | Produces vs Consumes | Finding | Ruling |
|---|---|---|---|
| 1→2 | 1:getEnv() → 2:checkOllama/listModels | match, env defaults 127.0.0.1:11434 / qwen3.5:4b | keep verbatim |
| 2→4 | 2:POST /api/ollama/chat → 4:overview route | match, server-only fetch | keep |
| 4→5 | 4:OverviewSchema/cache → 5:terms/impacts/outlook/quiz | match | keep |
| 4→7 | 4:cache/hash → 7:analyzeAndSave | match, hashArticle signature from test | keep `hashArticle(text:string):string` |
| 6→7,8,9,10 | 6:repo/articles → later tasks | match, Dexie stores as planned | keep |
| 5→8 | 5:QuizSchema → 8:grade/srs | match | keep |
| 1→6,7,8,9,10 | 1 creates pages → later modify | sequential, no parallel | sequential dispatch only |
| 4→7 | hooks/useAnalyze created in 4, modified in 7 | same file touch, sequential | Task7 modifies, no re-create |
| Task2 self | classifyStatus({ok,models},busy?) vs test calls | test signature is authority | Ruling: implement `classifyStatus(result:{ok:boolean,models:string[]}, busy:boolean)` exactly as test |
| Task9 self | filterEdges([{score}]) | signature authority is test | Ruling: `filterEdges(edges:{score:number}[]):{score:number}[]` minimum, extra fields allowed |
| Task10 self | retrieve(query, items) | test calls retrieve(string, array) | Ruling: `retrieve(query:string, docs:{id:string,text:string}[]):Promise<{id:string}[] \| docs[]>` keep max 5 |

- No plan-vs Global Constraints contradiction found. No mandated test asserts nothing (all asserts check values).
- Ruling: v1 same-PC localhost:3000 + same-PC Ollama, settings baseUrl passed per-request (design §8). Cost if wrong: Docker/Vercel needs rework, acceptable for v1.
- Ruling: keyword-only retrieval v1, no embeddings (design §8).

## Progress

- [x] Task 1: complete (commits 1f4e675..c36c158, review clean, 1 parked: settings save to Task 2+/6)
- [ ] Task 2
- [ ] Task 3
- [ ] Task 4
- [ ] Task 5
- [ ] Task 6
- [ ] Task 7
- [ ] Task 8
- [ ] Task 9
- [ ] Task 10

## Completions

- Task 1: complete (commits 1f4e675..c36c158, review clean)
- Task 2: fix round 1/5 (2 addressed, 0 open — classifyStatus 6-state, client/server split; commits 69c6c47..e58a8bd)
- Task 2: complete (commits c36c158..e58a8bd, review clean after fix)
- Task 2: minor (deferred): chat proxy 120s vs brief 8s justified for generation; model-not-found maps to down-message — triage in final review
- Task 3: fix round 1/5 (2 addressed, 0 open — committed fetchArticle coverage, UTF-8 verified + fe80::/10 fix; commits 58079c2..e6b33fc)
- Task 3: complete (commits e58a8bd..e6b33fc, review clean after fix)
- Task 4: fix round 1/5 (4 addressed, 0 open — real zod, shared chatOllama, staged 3-call; commits 831d886..8cea02a)
- Task 4: complete (commits e6b33fc..8cea02a, review clean after fix)
- Task 5: complete (commits 8cea02a..759ed21, review clean)
- Task 5: minor (deferred): QuizSchema truefalse/choices validation prompt-only; per-route mutex not global — triage in final review
- Task 6: complete (commits 759ed21..8c0318b, review clean)
- Task 6: minor (deferred): browser reload persistence needs manual check; delete/export scope for nodes/edges later — triage in final review
- Task 7: complete (commits 8c0318b..602f08b, review clean)
- Task 7: minor (deferred): analyzedAt double-now ms skew; re-save creates new record by design; fetch cancel missing; Invalid Date edge — triage in final review
- Task 8: complete (commits 602f08b..09b42fc, review clean)
- Task 8: minor (deferred): grade cache missing question, queue sort due-only, choice free-input pending Task5 choices — triage in final review
- Task 9: complete (commits 09b42fc..c3eb680, review clean)
- Task 9: minor (deferred): auto-trigger after save missing (manual button only); boundary tests thin — triage in final review
- Task 10: complete (commits c3eb680..37bfe92, review clean)
- Task 10: minor (deferred): empty-grounded still fetches (guidance OK, wording slightly misleading); coarse cache keys; O(quizzes×attempts) — triage in final review
