# 問題生成の多段検証＋回答別個別フィードバック Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 1記事5問の生成に独立AI監査・修正・再監査を追加し、objective問題の回答ごとにAI個別フィードバックを表示する。採点・SRS・既存解説はプログラムと即時表示のまま守る。

**Architecture:** 既存の生成Zod契約・正規化・数値グラウンディング・問題バンクの上に、監査→必要時修正→再監査の有界パイプラインを載せる。個別フィードバックは新しい `POST /api/analyze/objective-feedback` が問題・回答・記事文脈から1回生成し、レビュー画面は採点保存後に非同期で取得して既存結果カードへ追記する。

**Tech Stack:** Next.js App Router, TypeScript, React 19, Tailwind, Zod 4, Vitest + jsdom, Workers AI / Ollama, existing `chatAndRecord` / `withSlot`.

**Spec:** `docs/superpowers/specs/2026-12-25-ai-accuracy-design.md`

## Global Constraints

- 対象は「生成の多段チェック」と「回答ごとの個別フィードバック」の2つだけ。復習の転用問題生成（`/api/analyze/transfer`）は変更しない。
- 採点の正誤判定はプログラムのまま（`gradeObjectiveAnswer`）。採点・SRS・既存の静的解説表示をAIフィードバックで変えない。
- 新プロンプト版: `QUIZ_PROMPT_VERSION = "quiz-v5-verified"`、`QUIZ_AUDIT_PROMPT_VERSION = "quiz-audit-v1"`、`QUIZ_REVISE_PROMPT_VERSION = "quiz-revise-v1"`、`OBJECTIVE_FEEDBACK_PROMPT_VERSION = "feedback-v1"`。
- 監査結果JSON: `{ approved: boolean, issues: [{ questionIndex: 0-4, severity: "critical"|"minor", code: "wrong_answer"|"ambiguous"|"multiple_correct"|"ungrounded"|"explanation_mismatch"|"quality"|"other", reason: string ≤200 }] }`。`approved` は critical が0件のときだけ true、critical が1件以上なら false（スキーマで強制）。
- 生成パイプライン: 生成最大2 calls（生成1+修復1）→監査最大2 calls（監査1+修復1）→criticalがあれば修正最大2 calls（修正1+修復1）→再監査最大2 calls（再監査1+修復1）。典型2 calls（生成+監査合格）、critical時4 calls、段階修復込み最大8 calls。失敗時は未検証問題を返さず保存しない。
- 品質確認失敗の502文言: `QUALITY_CHECK_FAILED_MESSAGE = "問題の品質確認を通過できませんでした。少し時間をおいて、もう一度お試しください。"`。AI通信・無料枠・モデル・bindingエラーは既存文言・ステータスを維持。
- 監査を通過した最終5問だけを既存 `quiz_bank` に保存（キーは `QUIZ_PROMPT_VERSION` を含むため旧v4キャッシュは再利用しない）。監査・修正・失敗結果は保存しない。
- 個別フィードバック対象は `payload` が有効な全 `type:"objective"` カード（旧objective、新ルート、再利用・転用の子問題）。旧essay/choice/truefalse/shortは対象外。
- フィードバックAPI: `POST /api/analyze/objective-feedback`、request `{ sourceContext: string (≤1200字・空可), question: ObjectiveQuiz, response: ObjectiveResponse }` → response `{ feedback: ObjectiveFeedback }`。サーバーが正誤・正解・利用者解答表示を再計算し、クライアントの正誤は受け取らない。
- `ObjectiveFeedbackSchema`（strict）: `headline`≤60字、`diagnosis`≤240字、`keyDistinction`≤160字、`nextAction`≤160字、`essayConnection`≤160字。各非空。
- フィードバックは採点保存をブロックしない非同期処理。失敗時は「個別フィードバックを取得できませんでした。上の解説で確認できます。」を表示し、静的解説・正誤・SRSは残す。フィードバックはキャッシュしない（毎回答1回）。
- AI呼び出しは既存 `chatAndRecord` 経由、`withSlot`、許可モデル・無料枠ガード・usage記録を維持。usage kindは生成・監査・修正が `quiz`、個別フィードバックが新設の `feedback`。
- DBマイグレーション不要（既存 `quizzes`/`attempts`/`learn_events`/`ai_usage` 列で足りる）。既存の全挙動・UI・旧カードを壊さない。

## Review Focus

- 監査が誤答・複数正解・記事外数値を見逃す、またはminorだけの正常問題を拒否する: 監査プロンプトのcritical/minor定義と、critical→修正→再監査のテスト、minor合格テストで固定する。
- 再監査でcriticalが残る・監査/修正出力が壊れているのに問題を返す: 502 `QUALITY_CHECK_FAILED_MESSAGE`、バンク未保存、既存問題バンクに誤って当たらないことをテストで固定する。
- 個別フィードバックがクライアント申告の正誤を信じる、未完了応答や別モードを採点する: サーバーで `ObjectiveResponseSchema` + 完全性確認 + `gradeObjectiveAnswer` 再計算、 forged `correct` 無視をテストで固定する。
- フィードバック失敗・遅延で採点結果やSRSが失われる、または回答UIがブロックされる: 即時採点表示、非同期解決、失敗時フォールバック、Attempt/LearnEvent不変をページテストで固定する。
- 旧v4問題・旧カード・転用子問題での互換性: 旧v4キャッシュがv5生成を迂回しないこと、全objectiveカードでフィードバックが動くこと、旧カードが従来経路のままであることをテストで固定する。

---

### Task 1: 監査・修正・個別フィードバックの契約とプロンプト

**Files:**
- Modify: `lib/schemas.ts`
- Modify: `lib/objective-grading.ts`
- Modify: `lib/prompts.ts`
- Modify: `lib/ai/routeChat.ts`
- Test: `tests/objective-accuracy-contracts.test.ts`

**Interfaces:**
- Consumes: 既存 `ObjectiveQuizSchema`, `ObjectiveQuiz`, `ObjectiveResponse`, `gradeObjectiveAnswer`。
- Produces:
  - `ObjectiveResponseSchema`（mode判別union: `choice:{optionId}`, `order:{order:string[]}`, `classify:{assignments:Record<string,string>}`, `match:{pairs:Record<string,string>}`, `relation:{labels:Record<string,string>}`。ID≤20字、配列≤10、recordキー≤10、strict）
  - `QuizAuditIssueSchema` / `QuizAuditIssue`（`questionIndex` int 0..4、`severity` enum、`code` enum、`reason` 1..200字）
  - `QuizAuditResultSchema` / `QuizAuditResult`（`approved: boolean`, `issues: QuizAuditIssue[]` max20。criticalあり⇔approved=false をrefine）
  - `ObjectiveFeedbackSchema` / `ObjectiveFeedback`（strict、5フィールドの文字数上限）
  - `formatObjectiveResponse(quiz: ObjectiveQuiz, response: ObjectiveResponse | null | undefined): string`（不正解・未回答でも表示可能なら文字列、モード不一致・nullは `""`）
  - `QUIZ_AUDIT_PROMPT_VERSION = "quiz-audit-v1"`, `QUIZ_REVISE_PROMPT_VERSION = "quiz-revise-v1"`, `OBJECTIVE_FEEDBACK_PROMPT_VERSION = "feedback-v1"`
  - `QUIZ_AUDIT_SYSTEM`, `buildQuizAuditMessages(input: { source: string; questions: ObjectiveQuiz[] }): {role:string;content:string}[]`
  - `QUIZ_REVISE_SYSTEM`, `buildQuizReviseMessages(input: { source: string; questions: ObjectiveQuiz[]; issues: QuizAuditIssue[] }): {role:string;content:string}[]`
  - `OBJECTIVE_FEEDBACK_SYSTEM`, `buildObjectiveFeedbackMessages(input: { sourceContext: string; question: ObjectiveQuiz; responseText: string; correct: boolean; correctAnswer: string }): {role:string;content:string}[]`
  - `RouteChatOpts.kind` に `"feedback"` を追加

- [ ] **Step 1: 契約テストを書く（失敗確認用）**

`tests/objective-accuracy-contracts.test.ts` に次を書く。
- `ObjectiveResponseSchema` が5モードの正常形を通し、mode不一致/不正ID/空ID/過大配列/余分キー/不正なrecord値を拒否する。
- `QuizAuditResultSchema` が `approved:true, issues:[]`、`approved:true, issues:[minor]`、`approved:false, issues:[critical]` を通し、`approved:true + critical`、`approved:false + criticalなし`、範囲外 `questionIndex`、未知severity/code、reason 201字を拒否する。
- `ObjectiveFeedbackSchema` が正常5フィールドを通し、各上限超過・空文字・余分キー・欠落を拒否する。
- `formatObjectiveResponse`: 5モードそれぞれで利用者の解答表示（choiceは選択肢本文、orderは `A → B`、classifyは `項目：分類` の ` / ` 連結、matchは `左：右`、relationは `ノードA → ノードB：ラベル`）を返す。null・モード不一致は `""`。部分的順序でも表示できる。
- プロンプトビルダー: auditは元問題JSONと記事ソース・critical/minor定義・`approved`整合性を含む。reviseは元問題・critical issues・5問全体を返す指示を含む。feedbackは記事文脈・問題・利用者の解答・正誤・正解を含み、正解変更禁止・記事外事実禁止・不明は「確認できない」を含む。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/objective-accuracy-contracts.test.ts`
Expected: FAIL（新規schema/関数/promptが未実装）。

- [ ] **Step 3: `lib/schemas.ts` に契約を追加**

既存 `ObjectiveQuiz` 系の末尾に、strictなZod契約を追加する。`ObjectiveResponseSchema` は `z.discriminatedUnion("mode", ...)`。recordは `z.record(nonEmpty.max(20), nonEmpty.max(20))` とキー数上限 `.refine((r) => Object.keys(r).length <= 10)`。`QuizAuditResultSchema` は `.superRefine` で `const hasCritical = issues.some(i => i.severity === "critical"); if (approved !== !hasCritical) issue`。`ObjectiveFeedbackSchema` は5フィールドを `.strict()` で定義。

- [ ] **Step 4: `lib/objective-grading.ts` に `formatObjectiveResponse` を追加**

`formatCorrectAnswer` と対になる表示用整形を実装。`response === null || response === undefined || response.mode !== quiz.mode` は `""`。orderは `response.order.map(id => items.get(id) ?? id).join(" → ")`、classify/match/relationは正解整形と同じ区切りで利用者側の割当・対応・ラベルを使う。relationの不正ラベルはそのまま文字列表示してよい。

- [ ] **Step 5: `lib/prompts.ts` にプロンプトを追加**

既存 `QUIZ_OBJECTIVE_SYSTEM` は変更しない（監査・修正は別プロンプト）。`QUIZ_AUDIT_SYSTEM` は `BASE_RULES` を含み、審査対象と出力JSON形、critical/minorの定義（critical: 正解誤り、正解なし/複数、記事矛盾、記事外事実・数値、解説と正解の不一致、制約違反。minor: 表現・選択肢の質・軽微な曖昧さ）、`approved` とcriticalの整合、問題を書き換えず判定だけ返すことを明記する。`QUIZ_REVISE_SYSTEM` は元の5問とcritical指摘を直した5問全体を同じスキーマで返し、記事外事実・数値を作らず、指摘されていない問題は不要に変えないことを明記する。`OBJECTIVE_FEEDBACK_SYSTEM` は `BASE_RULES` を含み、固定の正解・正誤を変更せず、利用者の具体的な解答に触れ、記事文脈と問題にない事実・数値を追加せず、確認できないことは「確認できない」と書き、指定JSONの5フィールドだけを返すよう指示する。各 `build*Messages` は入力を見出し付きテキストにして system/user を返す。

- [ ] **Step 6: `lib/ai/routeChat.ts` の `RouteChatOpts.kind` に `"feedback"` を追加**

- [ ] **Step 7: 実行して合格を確認**

Run: `npx vitest run tests/objective-accuracy-contracts.test.ts tests/objective-quiz.test.ts tests/objective-grading.test.ts`
Expected: PASS。

- [ ] **Step 8: コミット**

```bash
git add lib/schemas.ts lib/objective-grading.ts lib/prompts.ts lib/ai/routeChat.ts tests/objective-accuracy-contracts.test.ts
git commit -m "feat: add audit, revision, and personal feedback contracts"
```

---

### Task 2: 生成ルートに監査→修正→再監査パイプラインを実装

**Files:**
- Modify: `lib/prompts.ts`（`QUIZ_PROMPT_VERSION` を `"quiz-v5-verified"` に変更）
- Modify: `app/api/analyze/quiz/route.ts`
- Test: `tests/objective-generation.test.ts`

**Interfaces:**
- Consumes: Task 1 の `QuizAuditResultSchema`, `QuizAuditIssue`, `QUIZ_AUDIT_PROMPT_VERSION`, `QUIZ_REVISE_PROMPT_VERSION`, `buildQuizAuditMessages`, `buildQuizReviseMessages`。
- Produces:
  - `QUALITY_CHECK_FAILED_MESSAGE`（route export）
  - `QUIZ_PROMPT_VERSION = "quiz-v5-verified"`
  - `POST /api/analyze/quiz` の応答は従来どおり `{ questions, fromCache }`。品質確認失敗は502 `{ message: QUALITY_CHECK_FAILED_MESSAGE }`。

- [ ] **Step 1: 生成ルートテストを新パイプラインへ更新・追加（失敗確認用）**

`tests/objective-generation.test.ts` を更新する。
- `QUIZ_PROMPT_VERSION` 期待値を `"quiz-v5-verified"` に変更。
- `mockedChat` を「generate / audit / revise」を system prompt または呼び出し順で返し分けるヘルパーにする（例: `mockedChat.mockImplementation` で `messages[0].content` を見る、または `mockResolvedValueOnce` を順に積む）。
- 正常系: 生成→監査合格の2 callsで200・`fromCache:false`。同一入力の2回目は監査済み結果をバンクから返しAI 0 calls・`fromCache:true`。
- 既存の正規化・修復テスト（`wrongChoices text`、orderテキスト/数値インデックス、classify未使用group、余分な形式名キー、未知キー拒否、数値グラウンディング、旧形式拒否）を、生成後の監査合格callを追加した期待call数へ更新する。生成1回目不正→生成2回目成功→監査合格は3 calls。
- 追加:
  - 監査がcriticalを返す→修正呼び出し→修正版を再監査合格→4 calls、修正版が返る。
  - 監査がminorのみ→approved trueで元の5問を返す。
  - 監査出力が不正→監査修復1回→合格。2回とも不正なら502。
  - 修正版が再監査でcritical→502 `QUALITY_CHECK_FAILED_MESSAGE`、`quiz_bank` 非保存、次回リクエストもキャッシュされない。
  - 修正出力が不正→修正修復1回→合格→再監査。修正2回とも不正なら502で非保存。
  - 旧 `quiz-v4-objective` キーに保存済みデータがあっても、v5リクエストは旧キャッシュを再利用せず監査パイプラインを通る（キーにv5が入ることを確認）。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/objective-generation.test.ts`
Expected: FAIL（監査呼び出し・v5版が未実装）。

- [ ] **Step 3: 生成ルートを実装**

`app/api/analyze/quiz/route.ts` に次を実装する。
- `QUALITY_CHECK_FAILED_MESSAGE` と `class QualityCheckError extends Error`。
- 既存 `generateQuiz` は初回生成+修復1回のまま。
- 監査用 `runAudit(questions, source, opts): Promise<QuizAuditResult>`: `buildQuizAuditMessages` → `chatContent` → `extractJson` → `QuizAuditResultSchema.safeParse`。JSON/スキーマ不正なら `STAGE_RETRY_SUFFIX` を付けて修復1回。2回とも不正なら `QualityCheckError`。
- 修正用 `runRevision(questions, issues, source, opts): Promise<ObjectiveQuizSet>`: `buildQuizReviseMessages` → `chatContent` → `parseQuizSetText`（正規化・スキーマ・数値グラウンディング）。不正なら修復1回。2回とも不正なら `QualityCheckError`。
- `generateVerifiedQuiz(source, opts)`:
  1. `base = await generateQuiz(source, opts)`
  2. `audit = await runAudit(base.questions, source, opts)`
  3. criticalが無く `audit.approved === true` なら `base`
  4. `revised = await runRevision(base.questions, criticalIssues, source, opts)`
  5. `reAudit = await runAudit(revised.questions, source, opts)`
  6. `approved === true` かつcriticalなしなら `revised`、そうでなければ `QualityCheckError`
- `withSlot` 内で `generateVerifiedQuiz` を呼び、成功時だけ `putQuizBank`。監査ログ等は保存しない。既存のモデル解決・URL検証・`NUM_PREDICT=4096`・usage `kind:"quiz"`・エラー分岐を維持し、`catch` で `QualityCheckError` は502 `QUALITY_CHECK_FAILED_MESSAGE` を返す。
- `lib/prompts.ts` の `QUIZ_PROMPT_VERSION` を `"quiz-v5-verified"` にする。

- [ ] **Step 4: 実行して合格を確認**

Run: `npx vitest run tests/objective-generation.test.ts tests/objective-accuracy-contracts.test.ts tests/objective-transfer.test.ts`
Expected: PASS。

- [ ] **Step 5: コミット**

```bash
git add lib/prompts.ts app/api/analyze/quiz/route.ts tests/objective-generation.test.ts
git commit -m "feat: verify and revise generated quizzes with a second AI pass"
```

---

### Task 3: 個別フィードバックAPIとクライアント取得ヘルパー

**Files:**
- Create: `app/api/analyze/objective-feedback/route.ts`
- Create: `lib/objective-feedback-client.ts`
- Test: `tests/objective-feedback.test.ts`
- Test: `tests/objective-feedback-client.test.ts`

**Interfaces:**
- Consumes: Task 1 の `ObjectiveResponseSchema`, `ObjectiveFeedbackSchema`, `ObjectiveFeedback`, `OBJECTIVE_FEEDBACK_PROMPT_VERSION`, `buildObjectiveFeedbackMessages`, `formatObjectiveResponse`、既存 `gradeObjectiveAnswer`, `isObjectiveResponseComplete`, `ObjectiveQuizSchema`, `normalizeObjectiveQuestionInput`, `chatAndRecord`, `withSlot`。
- Produces:
  - `POST /api/analyze/objective-feedback`（request `{ sourceContext, question, response }` → `{ feedback: ObjectiveFeedback }`）
  - `lib/objective-feedback-client.ts`:
    - `FEEDBACK_SOURCE_LIMIT = 1200`
    - `buildFeedbackSourceContext(article: { summary?: string; points?: string[]; excerpt?: string[] } | null | undefined): string`
    - `fetchObjectiveFeedback(input: { sourceContext: string; question: ObjectiveQuiz; response: ObjectiveResponse; fetchImpl?: typeof fetch; signal?: AbortSignal }): Promise<ObjectiveFeedback>`
    - `OBJECTIVE_FEEDBACK_ERROR_FALLBACK = "個別フィードバックを取得できませんでした。上の解説で確認できます。"`

- [ ] **Step 1: フィードバックAPIとクライアントのテストを書く（失敗確認用）**

`tests/objective-feedback.test.ts`（mocked `chatAndRecord`）:
- 正常（choice正解）: 200で `{ feedback }`。`mockedChat` 1回、opts.kind === "feedback"、プロンプトに利用者が選んだ選択肢本文・正解・「正解」・記事文脈・質問文が含まれる。
- 不正解: 利用者の誤答選択肢本文と「不正解」がプロンプトに入る。クライアントが偽の `correct:true` を送っても無視してサーバー採点（不正解）でプロンプトを作る。
- 入力不正: 空/壊れたquestion、mode不一致・未完了response、不正response形式、sourceContext 1201字、未知キー過多は400でAI未呼び出し。
- AI出力不正→修復1回→正常なら200、2回とも不正なら502・feedbackなし。
- 無料枠エラー（`FREE_EXHAUSTED_MESSAGE`）→429、binding欠如→502、Ollamaエラー→502の既存文言。
- sourceContext空でも200（文脈なしとしてプロンプト生成）。
- 5モードのいずれでも `formatObjectiveResponse` の表示がプロンプト `responseText` に使われることを1例以上確認。

`tests/objective-feedback-client.test.ts`:
- `buildFeedbackSourceContext` が summary・points・excerpt を連結し1200字以内、空/欠損で空文字、長文を切り詰める。
- `fetchObjectiveFeedback` が `/api/analyze/objective-feedback` にPOSTし、`{feedback}` を `ObjectiveFeedbackSchema` 検証して返す。HTTPエラー時はサーバー `message` のError、JSON不正/スキーマ違反はError。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/objective-feedback.test.ts tests/objective-feedback-client.test.ts`
Expected: FAIL（route/clientが未実装）。

- [ ] **Step 3: フィードバックAPIを実装**

`app/api/analyze/objective-feedback/route.ts` をサーバー専用で実装する。
- JSON parse失敗・`sourceContext` が文字列でない/1200字超は400 `UNKNOWN_MESSAGE`。
- `question` は `normalizeObjectiveQuestionInput` 後に `ObjectiveQuizSchema.safeParse`、`response` は `ObjectiveResponseSchema.safeParse`。成功後に `isObjectiveResponseComplete(question, response)` と `response.mode === question.mode` を確認。不正は400。
- `const { correct, correctAnswer } = gradeObjectiveAnswer(question, response)`、`responseText = formatObjectiveResponse(question, response)` を計算。
- `resolveRequestModel(undefined)` でモデル解決（本番Workers AI/ローカルOllama既定）。`withSlot` 内で `buildObjectiveFeedbackMessages` を `chatAndRecord` に渡す（`kind:"feedback"`, `maxTokens: 1200`, `timeoutMs: 60_000`, contextLenは env）。
- JSON抽出→`ObjectiveFeedbackSchema.safeParse`。不正なら `STAGE_RETRY_SUFFIX` で修復1回。2回とも不正なら `UNKNOWN_MESSAGE` を投げる。
- 成功時 `{ feedback: parsed.data }`。エラー分岐は既存quiz routeと同じく Ollama 502 / 無料枠429 / binding 502 / その他502。直接fetchしない。

- [ ] **Step 4: クライアントヘルパーを実装**

`lib/objective-feedback-client.ts`（client-safe）に `buildFeedbackSourceContext` と `fetchObjectiveFeedback` を実装する。`buildFeedbackSourceContext` は `[summary, ...points, ...excerpt].map(trim).filter(Boolean).join("\n\n").slice(0, FEEDBACK_SOURCE_LIMIT)`、入力なしは `""`。`fetchObjectiveFeedback` は `fetchImpl ?? fetch` でPOSTし、非OKならJSON `message` をErrorにし、OKなら `{ feedback }` を `ObjectiveFeedbackSchema.safeParse` して成功データを返す（失敗は `Error(UNKNOWN_MESSAGE)` 相当）。

- [ ] **Step 5: 実行して合格を確認**

Run: `npx vitest run tests/objective-feedback.test.ts tests/objective-feedback-client.test.ts tests/objective-accuracy-contracts.test.ts`
Expected: PASS。

- [ ] **Step 6: コミット**

```bash
git add app/api/analyze/objective-feedback/route.ts lib/objective-feedback-client.ts tests/objective-feedback.test.ts tests/objective-feedback-client.test.ts
git commit -m "feat: generate personalized feedback after objective answers"
```

---

### Task 4: 回答結果カードへ個別フィードバックを非同期表示

**Files:**
- Modify: `components/ObjectiveFeedback.tsx`
- Modify: `app/review/page.tsx`
- Test: `tests/objective-ui.test.tsx`
- Test: `tests/review-objective-page.test.tsx`

**Interfaces:**
- Consumes: Task 1 の `ObjectiveFeedback` 型、Task 3 の `buildFeedbackSourceContext`, `fetchObjectiveFeedback`, `OBJECTIVE_FEEDBACK_ERROR_FALLBACK`。
- Produces: `ObjectiveFeedback` の任意props `personalFeedback?: ObjectiveFeedback | null`, `personalFeedbackLoading?: boolean`, `personalFeedbackError?: string | null`。レビュー画面の回答後非同期取得と表示。

- [ ] **Step 1: UI・ページ統合テストを書く（失敗確認用）**

`tests/objective-ui.test.tsx`:
- `ObjectiveFeedback` に `personalFeedback` を渡すと「あなた専用フィードバック」セクションが見出し・診断・押さえる区別・次の行動・小論文との接続の順で表示される。
- `personalFeedbackLoading` で「あなた専用フィードバックを生成中…」、`personalFeedbackError` で指定フォールバック文言が表示される。
- どのpersonal propsも未指定ならセクション自体を表示しない（既存表示互換）。

`tests/review-objective-page.test.tsx`:
- 既存テストのfetchモックを `/api/analyze/objective-feedback` に対応させる（未対応だと予期しないfetchになるテストを更新）。
- 新規: objective回答直後に正誤・静的解説・次の問題へボタンが表示され、フィードバックfetchは非同期に1回呼ばれる。フィードバックpromiseを保留している間も静的結果は見え、回答ボタンは無効のまま次へ進める。promise解決後に個別フィードバック5要素が表示される。
- 新規: フィードバックfetchが502/例外でも、Attempt/LearnEventは1回だけ保存され、静的解説・次回日時が残り、フォールバック文言が表示される。`/api/analyze/grade` は呼ばれない。
- 新規: 個別フィードバックPOST本文に、表示中問題の記事文脈（summary/points/excerpt）・question・responseが入り、`correct` は送らない。
- 新規: 子問題（`parentQuizId` あり）の回答でも子問題の記事文脈が使われ、`attempt.rootQuizId` はルートIDのまま。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/objective-ui.test.tsx tests/review-objective-page.test.tsx`
Expected: FAIL（新props/非同期取得が未実装）。

- [ ] **Step 3: `components/ObjectiveFeedback.tsx` を実装**

任意propsを追加し、既存の静的解説セクションの後・次回日時の前に「あなた専用フィードバック」を追加する。loading中は生成中メッセージ、error時はエラー文言、ready時は `personalFeedback` の5フィールドを各見出し付きで表示する。propsがすべて未指定ならセクションを出さない。モバイル向け `break-words` と既存Tailwind配色を踏襲する。

- [ ] **Step 4: `app/review/page.tsx` を実装**

- `type PersonalFeedbackState = { status: "loading" } | { status: "ready"; data: ObjectiveFeedback } | { status: "error"; message: string }`
- state `personalFeedback: Record<string, PersonalFeedbackState>` を追加（キーはルート問題 `rootQuiz.id`）。
- `handleObjectiveAnswer` で既存のAttempt/LearnEvent保存・results更新・notice設定を**先に**完了し、その直後に非同期でフィードバックを開始する:
  - `const article = articleById.get(displayQuiz.articleId);`
  - `const sourceContext = buildFeedbackSourceContext(article);`
  - `setPersonalFeedback(prev => ({ ...prev, [rootQuiz.id]: { status: "loading" } }))`
  - `void fetchObjectiveFeedback({ sourceContext, question: displayQuiz.payload, response }).then(...ready...).catch(...error with OBJECTIVE_FEEDBACK_ERROR_FALLBACK...)`
  - `grading` は attempt 保存完了時に解除し、フィードバック待ちで回答ボタンや次へをブロックしない。未マウント時はstate更新しない（既存 `mountedRef` があれば利用、なければ追加）。
- `results[currentQuiz.id].kind === "objective"` の `ObjectiveFeedback` に、`personalFeedback[currentQuiz.id]` の状態から `personalFeedback` / `personalFeedbackLoading` / `personalFeedbackError` を渡す。
- 既存の転用解決・SRS・旧カード経路・静的解説は変更しない。

- [ ] **Step 5: 実行して合格を確認**

Run: `npx vitest run tests/objective-ui.test.tsx tests/review-objective-page.test.tsx tests/objective-feedback.test.ts tests/objective-feedback-client.test.ts`
Expected: PASS。

- [ ] **Step 6: 全テスト・型検査**

Run: `npm test`
Expected: 全テストファイル PASS（既存373件＋新規を含む）。

Run: `npm run typecheck`
Expected: エラーなしで終了。

- [ ] **Step 7: コミット**

```bash
git add components/ObjectiveFeedback.tsx app/review/page.tsx tests/objective-ui.test.tsx tests/review-objective-page.test.tsx
git commit -m "feat: show asynchronous personal feedback on objective results"
```

---

## 実行後のデリバリー（コントローラー作業）

- Task 4 完了後、`npm test` と `npm run typecheck` を再実行し、`npx opennextjs-cloudflare build` が成功することを確認する。
- DBスキーマ変更はないためD1マイグレーションは不要。`git push origin main` → `npx wrangler deploy` → 公開URLで主要画面・APIを確認する。
- 公開URLで `/api/analyze/quiz` の実生成（監査込み）と、`/api/analyze/objective-feedback` の実フィードバック生成を可能な範囲で確認する。実AI品質・スマホ実機は未確認項目を明記する（AGENTS.md）。
