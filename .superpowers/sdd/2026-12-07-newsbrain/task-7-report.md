# Task 7 report — 分析→保存統合＋重複防止

- Status: done
- Commits: `602f08b feat: analyze save integration`（BASE `8c0318b` からの差分: 4 files, +621/-26。`.superpowers/` は含めず untracked のまま）
- Test summary:
  - TDD: `tests/dedupe.test.ts` 先行作成→`npx vitest run tests/dedupe.test.ts` で RED（2 failed: `dedupeKey`/`buildExcerpts is not a function`、hashArticle same/different の3件はPASS）→実装→GREEN（5/5 PASS）
  - `npx vitest run`（全件）→ PASS（8 files, 80 tests）
  - `npx tsc --noEmit` → PASS（エラーなし）
  - `npm run build` → PASS（`/analyze` 含む全19ルート正常）
- Concerns / 申告事項:
  - `lib/cache.ts`: `node:crypto` 依存を外し純TSのSHA-256実装＋`TextEncoder`のみにした（クライアント安全化。`useAnalyze` から `dedupeKey` を直接使うため）。SHA-256正当性は一時テストで `node:crypto` の既知ベクトル（`abc`→`ba7816…`、空文字→`e3b0…`）と一致確認後に一時ファイルを削除。新規 `normalizeModel` / `dedupeKey(text,model)` / `buildExcerpts(text)`（500字×最大3件、全文なし）。既存export（`CACHE_TTL_MS/hashArticle/cacheKey/cacheGet/cacheSet/clearCache`）の署名は不変で `app/api/analyze/overview` は無改修で動作。
  - `hooks/useAnalyze.ts`: `analyzeAndSave(input)->{articleId,fromCache,analyzedAt}` を追加。同一ハッシュ＋同一モデルはクライアント側 `dedupeKey` Map 照合でfetch自体を省略（`fromCache:true` 表示）、サーバー側24hキャッシュとも二重化。保存は `saveArticle` に `publishedAt`（取得日）/`analyzedAt`（分析時）/`excerpt=buildExcerpts`＋要約・要点・背景を渡し、`savedAt/updatedAt` は保存時刻で分離。無題時は本文先頭80字をタイトル化。失敗時（Ollama停止・検証失敗・保存失敗）はnull返却＋`state.error` にサーバー指定文言のみ（`Ollamaに接続できません…`/`AIモデルが見つかりません…`/`確認できない`）、偽結果は作らない。`articleId/analyzedAt` をstate保持し再表示に使う。`reset` は両方クリア。
  - `app/analyze/page.tsx`: URL/本文タブ＋段階進捗（`段階 要約/要点/背景/完了 (done/total)`）＋キャンセル＋リセット＋保存＋再表示を統合。URLタブは `/api/article/fetch` でタイトル・サイト・公開日・抜粋取得→抜粋を分析テキストに転用（全文は保持しない）。結果部に公開日/分析日/保存日時を分離表示、`fromCache` 時は「キャッシュから表示しました（再推論なし）」、保存後はID＋「保存済み記事を再表示」＋ライブラリリンク＋保存抜粋を表示。
  - 重複保存の扱い: 再分析自体は防止するが、保存は実行ごとに新規レコード（Articleにハッシュ列がなく本文非永続の方針と整合）。同一内容の再保存でレコード増殖は許容（ライブラリ側で削除可能）。
- Report path: `C:\newsbrain\.superpowers\sdd\2026-12-07-newsbrain\task-7-report.md`
