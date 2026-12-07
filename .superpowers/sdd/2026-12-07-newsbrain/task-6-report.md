# Task 6 report — ライブラリ保存＋データ管理

- Status: done
- Commits: `8c0318b feat: library persistence`（BASE `759ed21` からの差分: 9 files, +976/-89。`.superpowers/` は含めず untracked のまま）
- Test summary:
  - `npx vitest run tests/repo.test.ts` → PASS（7/7: title/savedAt必須・空title拒否、抜粋500字×3件上限、全文フィールド破棄、export roundtripでfav保持、不正import拒否、q/category/fav絞込＋新旧/タイトル順、9ストア＋既定8カテゴリ宣言）
  - `npx vitest run`（全件）→ PASS（7 files, 75 tests）
  - `npx tsc --noEmit` → PASS（エラーなし）
  - TDD順守: テスト先行→`Cannot find module '../lib/validate'` でFAIL確認→実装→PASS
- Concerns / 申告事項:
  - `dexie@^4.4.7` をdependenciesに追加。DB名 `newsbrain` はTask 2と共有、スキーマ版は2（既存v1=settingsのみ からの移行用）。settingsストアは out-of-lineキー（`''`）でTask 2の生IndexedDB（`put(value,"ollama")`）と互換にし、ollama設定はキー `"ollama"`、他は分離キーで共存。
  - 上記競合回避のため設定画面を共有repo経由に統一（`getOllamaSettings/saveOllamaSettings`、Dexie不可時はlocalStorage写しを維持）。UI・文言は変更なし。
  - `lib/validate.ts`: `ArticleSchema`（title/savedAt必須、抜粋500字×3件、`body/fullText`等はstripで破棄＝全文カラムなし）、`CategorySchema`、`ExportSchema(version:1)`、`OllamaSettingsSchema`。
  - `lib/db.ts`: 9 stores（articles,terms,nodes,edges,quizzes,attempts,learnEvents,settings,categories）＋既定8種（AI・テクノロジー/経済・金融/政治・国際/環境・エネルギー/科学・医学/社会問題/ビジネス/その他）＋`ensureSeeded/exportJSON/importJSON/clearAllData`。importはZod検証後に一括書込（部分書込なし）。
  - `lib/repo/articles.ts`: `saveArticle/listArticles({q,category,sort,fav})/getArticle/deleteArticle/updateMemo`＋`toggleFav`。絞込・整列は純粋関数 `filterArticles` に分離（テスト・将来retrieve再利用可）。deleteはterms/quizzesも連鎖削除。
  - ライブラリ画面: 検索・カテゴリ・新旧/タイトル順・fav絞込、一覧・詳細再表示・メモ保存・削除・fav・export/import、空状態案内＋loading/error/saved表示。設定画面にデータ管理節（export/import/全削除＝2段階確認）を追加。
  - Dexie実 read/write はブラウザ実行のみ（nodeテストはスキーマ・純粋関数・スキーマ宣言レベル）。リロード永続は手動確認待ち。
- Report path: `C:\newsbrain\.superpowers\sdd\2026-12-07-newsbrain\task-6-report.md`
