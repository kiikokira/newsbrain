# Final fix report — 5 Importants (2026-12-07)

全ブランチレビューのImportant 5件を一括修正。`fix: final review 5 importants`。

## 1. 4択の選択肢が復習UIに出ない → `app/review/page.tsx`＋`lib/db.ts`

- `QuizEntry` に `choices?: string[]` を追加（旧データ互換のため任意、Dexieインデックス変更なし）。
- `choice` 型で `choices>=2` がある場合、ラジオ選択肢（fieldset＋`input[type=radio]`）を表示し、選択を `answers[quizId]` に格納。自由入力欄はこの場合のみ非表示（旧データのchoiceは従来通り自由入力）。
- `truefalse` は○×ボタンのみ維持（選択中ボタンの強調＋`aria-pressed`追加のみ）。
- `gradeStrict` との整合：ラジオは選択肢文字列そのものを格納するため厳密一致判定と一致する。

## 2. QuizSchema型制約がprompt任せ → `lib/schemas.ts`＋`tests/analyze2.test.ts`

- `QuizQuestionSchema` の `.refine` を `.superRefine` に置換し強制化：
  - `truefalse` → `answer ∈ {○, ×}` 以外を拒否。
  - `choice` → `choices>=2` 維持＋`answer ∈ choices` を拒否条件に追加。
  - `short` / `truefalse` → `choices` 付きを拒否（空配列も不可）。
- 既存 `tests/analyze2.test.ts` は全件通過（validQuizは全制約を満たす）。同ファイルに `quiz type constraints` describeを6件追加（choice不一致・1件choices・○×外・truefalse/shortのchoices付きを拒否、正系を受容）。

## 3. 同時実行1がper-route mutex → `lib/mutex.ts`新設＋全経路で共用

- `lib/mutex.ts` に共有 `withSlot` を新設（旧per-file実装と同一セマンティクス）。
- 既存per-file `tail` を置換：overview/terms/impacts/outlook/quiz/relations の6件はローカル `withSlot` を削除し共有importに切替。
- `grade`（従来mutexなし）・`ask`・`coach`・`app/api/ollama/chat` も共有 `withSlot` で直列化。ask/coachは finding の「全analyze系」に含め対象とした（いずれもOllama直叩きのため）。
- `chat` プロキシは `request.signal` 転送＋`timeoutMs: 120_000` を明示。closure内参照でTS narrowingが切れたため `const messages = body.messages` を追加（`tsc` エラー1件を修正）。

## 4. 保存直後の関連提案が手動のみ → `hooks/useAnalyze.ts`

- `analyzeAndSave` 成功後に `proposeRelationsFireAndForget(record.id, overview)` を呼ぶ（awaitなし）。
- 内容：他記事を `db.articles` から取得（最大20件、概要＋要点＋背景をtext化）→ `POST /api/analyze/relations {newId, text, candidates}` → `toId`既知・0.4以上（`CANDIDATE_THRESHOLD`）のみ `db.edges.bulkPut`。
- 全体をtry/catchで包み失敗無視。保存フロー（setState/return）は変更なし。マップ画面の手動「関連を提案」はそのまま残し再試行可。UI文言の追加なし。

## 5. isAllowedUrlが数値IPリテラルを逃す → `lib/ssrf.ts`＋`tests/ssrf.test.ts`

- `node:net.isIP` ベースに変更：`canonicalIpLiteral()` が正規IPまたはinet_aton風数値リテラルを正規ドット10進に直し、`isPrivateIp` で判定。
- 新設 `parseNumericIPv4()`（export）：1〜4パート、10進/`0x`16進/先行0の8進混在に対応。例：`2130706433`→127.0.0.1、`0x7f.0.0.1`→127.0.0.1、`0177.0.0.1`→127.0.0.1。`09`等の曖昧表記・ホスト名はnull。
- 備考：現行NodeのURLパーサはこれらを既に正規化するため `isAllowedUrl` 単体では従来も遮断できていたが、パーサ依存を排し二重化した。`resolveAndValidate` のDNS後チェックは維持（変更なし）。
- テスト追加：数値リテラル6件（`2130706433`/`0x7f.0.0.1`/`0x7F000001`/`0177.0.0.1`/末尾ドット/`3232235521`）の拒否、`parseNumericIPv4` の変換6件・null 6件、`resolveAndValidate` に3件追加。

## 検証

- `npx vitest run`：11ファイル・126テスト全通過（analyze2 14件・ssrf 追加分含む）。
- `npx tsc --noEmit`： clean（chat routeのnarrowing修正後）。
- `npm run build`：成功（23ページ、型エラーなし）。
