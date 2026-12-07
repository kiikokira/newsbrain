# Task 5 report — 用語・影響・展望・問題生成

- Status: done
- Commits: `759ed21 feat: terms impacts outlook quiz` （BASE `8cea02a` からの差分: 7 files, +980/-1）
- Test summary:
  - `npx vitest run tests/analyze2.test.ts` → PASS（9/9: Term valid・bad level拒否・impacts valid・未知視点拒否・outlook valid・predictions欠落拒否・quiz valid・空quiz拒否・型欠落拒否）
  - `npx vitest run`（全件）→ PASS（6 files, 68 tests）
  - `npx tsc --noEmit` → PASS（エラーなし）
  - TDD順守: 先にテスト作成→スキーマ欠落でFAIL確認（9 failed, `safeParse` undefined）→実装→PASS
- Concerns / 申告事項:
  - `lib/schemas.ts` に実zodで追加: `TermSchema`（term/level[初級|中級|上級]/explanation）、`ImpactsSchema`（5視点enum・1〜5件・viewpoint重複拒否）、`OutlookSchema`（facts/predictions各1件以上）、`QuizSchema`（choice/truefalse/short各型1問以上、choiceはchoices 2件以上必須）。`lib/cache.ts` は変更なしで再利用。
  - `lib/prompts.ts` に `TERMS/IMPACTS/OUTLOOK/QUIZ_SYSTEM`＋`build*Messages`＋`*-v1` バージョン定数を追加。BASE_RULES（JSONのみ・「確認できない」・捏造禁止）を踏襲。
  - 4 routeはTask 4踏襲: chatOllama経由のみ（直接fetchなし・grep確認）、サーバー内ミューテックスで同時1、前方chunk優先＋inputBudget、format:"json"＋Zod検証＋修復再試行1回、不通時DOWN/NO_MODEL文言（502）・その他「確認できない」（入力不正は400）。quizのみNUM_PREDICT=2048（3問以上の出力余裕）。
  - termsはキャッシュキーに用語＋レベルを含め、レベル切替時は当該用語のみ再生成。応答のterm/levelはリクエスト指定を正とする（AIのecho置換を防止）。
  - `tests/analyze2.test.ts` の「Term valid」「Quiz rejects {}」相当を含む9件を作成（plan現物は参照せずbrief準拠）。
- Report path: `C:\newsbrain\.superpowers\sdd\2026-12-07-newsbrain\task-5-report.md`
