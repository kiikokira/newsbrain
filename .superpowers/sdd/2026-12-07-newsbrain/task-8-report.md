# Task 8 report — 復習SRS＋採点

## Status
Done. TDD red (module missing) → green. `npx vitest run` 9 files / 87 tests PASS, `npx tsc --noEmit` PASS. Committed.

## Commits
- `feat: review srs and grading` (BASE 602f08b)

## Test summary
- `tests/srs.test.ts` (new, 7 tests): wrong→翌日 (level 1–5 全て翌日), correct→進行 (L1→3日後/L2→7日後/L3→30日後), nextLevel 上限5・不正解リセット, 間隔 1/3/7/30, gradeStrict 一致・空白・○/×ゆれ・空文字否認, 合格点70.
- Full suite: 9 files / 87 tests PASS. tsc clean.

## Implementation
- `lib/srs.ts` (new): `nextReview(now, level 1–5, correct): Date`（不正解→翌日、正解→1段進行 3/7/30日、上限5）、`nextLevel` / `intervalDaysForLevel` / `clampLevel`、`gradeStrict`（NFKC＋trim＋空白潰し＋○/×ゆれ吸収＋小文字化の厳密一致、空文字は不正解）、`GRADE_PASS_SCORE=70` / `isPassingScore`。
- `app/api/analyze/grade/route.ts` (new): `POST {answer, rubric, question?}` → `{score, pass, reason}`。厳密一致は Ollama を呼ばず 100点。以外は Ollama `format:"json"`＋Zod `{score 0–100 int, reason}`＋修復再試行1回、24hキャッシュ。`pass = score>=70`。不通時は指定文言のみ 502（偽結果なし）。
- `lib/prompts.ts`: `GRADE_PROMPT_VERSION="grade-v1"`＋`GRADE_SYSTEM`/`buildGradeMessages` 追加。
- `lib/db.ts`: `AttemptEntry` に `reason?: string` を追加（indexed field 不変のため schema version 据え置き）。
- `app/review/page.tsx`: quizzes/attempts/learnEvents を使用。統計（正答率・未復習数＝期限到来＋未出題・苦手記事ワースト3）、復習キュー（期限優先）、choice/truefalse は厳密判定・short は grade API（失敗時 strict フォールバック）、attempts（点数・理由・日時）と learnEvents（`learn-${quizId}`/次回予定・level）を保存、loading/error/saved 表示つき。

## Concerns
- `QuizEntry` に choices/explanation が無いため choice 型は自由入力で厳密判定する（選択肢表示なし）。選択肢表示が必要なら Task 5 側の保存形拡張が要る。
- learnEvents は quiz 単位（`learn-${quizId}`）で管理し、同一 article の複数問題に対応。article 単位集計が要る場合は集計側で吸収する想定。
- `.superpowers/` は untracked のまま残し、commit 対象外とした。
