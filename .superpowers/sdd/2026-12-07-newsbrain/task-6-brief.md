# Task 6 brief — ライブラリ保存＋データ管理

Files: lib/db.ts, lib/repo/articles.ts, lib/repo/settings.ts, lib/validate.ts, app/library/page.tsx実装. Test tests/repo.test.ts. Interfaces: saveArticle(), listArticles({q,category,sort,fav}), getArticle, deleteArticle, updateMemo, exportJSON/importJSON. Dexie newsbrain stores articles,terms,nodes,edges,quizzes,attempts,learnEvents,settings,categories. 既定カテゴリ8種. Zod検証. export/import/全削除は設定画面にも.

Steps plan通り. Verify vitest + tsc. Commit `feat: library persistence`. BASE 759ed21.

Notes: dexieをpackage.jsonに追加。全文保存しない（抜粋＋要約のみ）。Task2 settings保存と競合しないよう settings storeは ollama設定と分離キーで共存。
