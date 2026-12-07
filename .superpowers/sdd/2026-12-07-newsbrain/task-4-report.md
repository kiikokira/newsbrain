# Task 4 report — 分析パイプライン核（概要・要点・背景）

- Status: done
- Commits: `831d886 feat: staged overview analysis` （BASE `e6b33fc` からの差分: 7 files, +508）
- Test summary:
  - `npx vitest run tests/analyze.test.ts` → PASS（2/2: 5000字chunk分割、OverviewSchema空拒否）
  - `npx vitest run`（全件）→ PASS（5 files, 54 tests）
  - `npx tsc --noEmit` → PASS（エラーなし）
  - TDD順守: 先にテスト作成→モジュール欠落でFAIL確認→実装→PASS
- Concerns / 申告事項:
  - `lib/schemas.ts` は依存ゼロの最小Zod互換API（`safeParse`/`parse`）で実装。`zod` パッケージは未追加（package.json に不在のため）。Task 5 で `TermSchema`/`QuizSchema` を同ファイルに追加する想定。将来的に本家zodへ置換可。
  - 概要routeは「要約→要点→背景」の3論理ステージを単一 `format:"json"` プロンプトのセクションとして逐次実行し、リクエスト間はサーバー内ミューテックスで同時実行1を保証。前方chunk優先（先頭3chunk＋context予算で打切り）。JSON崩れ時のみ修復再試行1回。
  - Ollama停止時→指定の接続文言、モデル404時→モデル文言、それ以外の検証失敗→「確認できない」のみ返し、偽結果を返さない。
  - `hooks/useAnalyze.ts` は `/api/analyze/overview` 経由のみで、Ollama直呼び・`ollama-server` importなし（grep確認済み）。
- Report path: `C:\newsbrain\.superpowers\sdd\2026-12-07-newsbrain\task-4-report.md`

## Fix round 1/5（review findings対応）

- Commits: `8cea02a fix: real zod schemas, shared chatOllama helper, staged 3-call overview`
- 対応内容:
  1. `zod@4.6.7` をpackage.json/package-lock.jsonに追加し、`lib/schemas.ts` の自作shimを `z.object(...)` に置換。`OverviewSchema` に加え段階用 `SummarySchema`/`PointsSchema`/`BackgroundSchema`（Task 5拡張の土台）を同ファイルに定義。`OverviewSchema.safeParse({}).success===false` は維持。
  2. `lib/ollama-server.ts`（server-only）に共有ヘルパー `chatOllama({baseUrl,model,messages,format,options,timeoutMs,signal})`＋`OllamaChatError(DOWN|NO_MODEL)` を追加。`app/api/ollama/chat/route.ts` と `app/api/analyze/overview/route.ts` の双方がこれを使用。analyze route内の `fetch(${base}/api/chat)` 直接呼び出しは削除（grep確認）。クライアントからのserver helper importなし（hookは `/api/analyze/overview` 経由のみ）。
  3. 概要分析を3段階の順次Ollama呼び出しに分割（要約→要点→背景＋provenance）。各段階は `format:"json"`＋Zod検証＋修復再試行1回、サーバー内ミューテックスで同時実行1、前方chunk優先・`inputBudgetChars`・`MAX_CHUNKS`維持。`PROMPT_VERSION` を `overview-v2` にbump（キャッシュキーに反映、v1残渣は自然失効）。
  4. `tests/analyze.test.ts` を7件に拡張（既存2件維持＋valid受入・provenance件数不一致拒否・hash決定性・cacheKey識別・cache roundtrip）。
- Test summary:
  - `npx vitest run tests/analyze.test.ts` → PASS（7/7）
  - `npx vitest run`（全件）→ PASS（5 files, 59 tests）
  - `npx tsc --noEmit` → PASS（エラーなし）
