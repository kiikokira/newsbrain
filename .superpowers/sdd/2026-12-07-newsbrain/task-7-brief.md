# Task 7 brief — 分析→保存統合＋重複防止

Files: Modify app/analyze/page.tsx, hooks/useAnalyze.ts, lib/cache.ts. Test tests/dedupe.test.ts (hashArticle same/different).

Interfaces: analyzeAndSave(input)->{articleId,fromCache}. 同一ハッシュ＋同一モデルは再推論せずキャッシュ表示、fromCache表示、公開日/分析日/保存日時分離保存.

Verify `npx vitest run tests/dedupe.test.ts && npm run build`, commit `feat: analyze save integration`. BASE 8c0318b.

Notes: Task4-6のIFを使う。URL/本文タブ＋段階進捗＋キャンセル＋保存＋再表示をanalyze画面に統合。Ollama停止時は指定文言、偽結果なし。
