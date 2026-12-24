# 小論文対策型・短時間問題 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 記事1件につき5問の短時間・操作式問題を1回のAI呼び出しで生成し、プログラム採点・解説表示・別記事への転用復習までを、AI無料枠を浪費せずに動かす。

**Architecture:** 純粋なZod契約・採点・数値検証を先に固定し、Dexie v4／D1 0004／同期で新フィールドを保存する。生成は共有問題バンク（D1＋メモリ）で再利用し、復習はルート問題のSRSを維持したまま、既存子問題→別記事の既存問題複製→必要時だけ転用API→元問題フォールバックの順で表示問題を解決する。

**Tech Stack:** Next.js App Router, TypeScript, React 19, Tailwind, Zod 4, Dexie 4, Cloudflare D1, Workers AI / Ollama, Vitest + jsdom.

**Spec:** `docs/superpowers/specs/2026-12-24-short-quiz-design.md`

## Global Constraints

- 1記事につき5問。形式は10種（`key_point`, `cause_order`, `root_cause`, `perspectives`, `data_reading`, `claim_evidence`, `solution_compare`, `relation_sort`, `summary_accuracy`, `fact_opinion_inference`）から重複なし。スキルは6種（`reading`, `structure`, `multi`, `logic`, `data`, `solution`）で3種以上。操作は `choice`, `order`, `classify`, `match`, `relation` の5種。
- 問題文≤160字、補足≤300字、各項目≤70字、解説 `correct`≤160字、`wrongChoices[].reason`≤100字、`pitfalls` 最大3件・各≤100字、`essayTip`≤120字、`background`≤160字。IDは1〜20字。
- 文字数上限・値は設計書 §5.2 のワイヤー形式に固定する。AI出力・Dexie・D1・同期・テストで同じ形を使う。
- 数値グラウンディングは `data_reading` のみ。NFKC＋数字間カンマ除去後の `\d+(?:\.\d+)?` を数値比較し、`background` と `essayTip` は対象外。単位・％・割・漢数字・万億は換算しない。
- objectiveの採点でAI APIを呼ばない。AI呼び出しは既存の `chatAndRecord` 経由、プロンプト版は `quiz-v4-objective` と `quiz-transfer-v1`、1記事の標準生成は1 call＋不正時のみ修復再試行1回。
- Dexieは `DB_VERSION = 4`、D1は `0004_objective_quizzes.sql`。既存テーブル・列・旧カード（essay/choice/truefalse/short）・知識・マップ・履歴・同期を壊さない。
- 実装後は AGENTS.md に従い `npm test` → `npm run typecheck` → D1マイグレーション適用 → `npx opennextjs-cloudflare build` → `npx wrangler deploy` → 公開URL確認まで行う。コード変更はコミットし、`main` にpushする。

## Review Focus

- AIが不正なJSON・欠けた `wrongChoices`・件数違いを返した: 1回だけ修復再試行し、駄目なら502で偽問題を返さず、記事保存は残る。→ Task 1/3 のスキーマ・生成ルートテストで固定する。
- `data_reading` が記事にない数値や部分一致（`20` と `2024`）を使った: 修復再試行または失敗し、捏造問題を保存しない。→ Task 1/3/6 の数値検証テストで固定する。
- 別記事がない・転用API失敗・オフラインの復習: 復習が止まらず元問題へフォールバックする。→ Task 6 のクライアント解決テストで固定する。
- 記事削除後: 子問題やSRSイベントが孤立せず、子問題の元記事だけ消してもルートSRS・履歴が残る。→ Task 2 の削除対象テスト、Task 5 の `rootQuizId` テストで固定する。
- 旧D1/Dexie行・旧essayカード: 新列がNULLでも読み込め、旧カードは従来の採点・復習が動く。→ Task 2 の同期互換テスト、既存の `quiz-essay.test.ts` / `grade-essay.test.ts` で固定する。

---

### Task 1: Objective問題の純粋契約・採点・数値検証

**Files:**
- Create: `lib/objective-quiz.ts`
- Create: `lib/objective-grading.ts`
- Create: `lib/objective-grounding.ts`
- Modify: `lib/schemas.ts`
- Test: `tests/objective-quiz.test.ts`
- Test: `tests/objective-grading.test.ts`

**Interfaces:**
- Consumes: なし（既存 `lib/schemas.ts` の `nonEmpty` などは再利用してよい）。
- Produces:
  - `OBJECTIVE_QUIZ_FORMATS`（設計書の10値、この順）、`ObjectiveQuizFormat`
  - `OBJECTIVE_QUIZ_MODES = ["choice","order","classify","match","relation"] as const`、`ObjectiveQuizMode`
  - `ESSAY_SKILLS = ["reading","structure","multi","logic","data","solution"] as const`、`EssaySkill`
  - `FORMAT_TO_SKILL: Record<ObjectiveQuizFormat, EssaySkill>`、`skillForFormat(format: ObjectiveQuizFormat): EssaySkill`
  - `OBJECTIVE_FORMAT_LABELS: Record<ObjectiveQuizFormat,string>`、`ESSAY_SKILL_LABELS: Record<EssaySkill,string>`、`formatLabel(format: string): string`、`skillLabel(skill: string): string`
  - `ObjectiveQuizSchema`（`mode` 判別union）、`ObjectiveQuiz`、`ObjectiveQuizSetSchema`、`ObjectiveQuizSet`
  - `ObjectiveResponse`、`formatCorrectAnswer(quiz: ObjectiveQuiz): string`、`gradeObjectiveAnswer(quiz, response): { correct: boolean; correctAnswer: string }`、`isObjectiveResponseComplete(quiz, response): boolean`
  - `ungroundedNumbers(quiz: ObjectiveQuiz, source: string): string[]`

- [ ] **Step 1: メタデータのテストを書く（失敗確認用）**

`tests/objective-quiz.test.ts` に、`skillForFormat` の全形式対応（例: `key_point`/`summary_accuracy`→`reading`、`cause_order`/`root_cause`→`structure`、`perspectives`→`multi`、`data_reading`→`data`、`claim_evidence`/`fact_opinion_inference`/`relation_sort`→`logic`、`solution_compare`→`solution`）、ラベル関数、形式10値・モード5値・スキル6値の配列を検証するテストを書く。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/objective-quiz.test.ts`
Expected: FAIL（`lib/objective-quiz.ts` が存在しない）。

- [ ] **Step 3: `lib/objective-quiz.ts` を実装**

上記の定数・型・`FORMAT_TO_SKILL`・ラベル表・関数を実装する。表示名は設計書 §5.1 の表と完全一致させる（例: `reading`→`課題文の読解力`、`structure`→`問題の構造分析`、`multi`→`多面的な考察`、`logic`→`論理的な文章構成`、`data`→`資料読解力`、`solution`→`政策提案・問題解決力`）。

- [ ] **Step 4: スキーマと数値検証のテストを書く**

`tests/objective-quiz.test.ts` に正常な5問fixture（`key_point` choice / `cause_order` order / `perspectives` match / `data_reading` choice / `solution_compare` choice、各スキルが3種以上）を定義し、次を検証する。
- 正常fixtureと5種すべてのmodeが `ObjectiveQuizSetSchema` を通る。
- 5問でない、形式重複、スキル2種以下、choiceの選択肢1件/5件、`answerId` 不在、`wrongChoices` の不足・余分・重複、非choiceの `wrongChoices`、choiceの `pitfalls`、orderの重複/欠落/未知ID、classifyの未割当・未知group・グループ未使用・label不一致、matchの非全単射、relationの未知node・自己ループ・options外answer、文字数上限超過を拒否する。
- `ungroundedNumbers`: `data_reading` でソース「売上は１，０００億円、前年比20%」に対し「1000」は一致、「1,000.0」は一致、「20%」は一致（値比較）、「20」はソース「2024年」に不一致、「3.14」は「3.1」に不一致、`background`/`essayTip` 内の数値は無視、非 `data_reading` は常に `[]` を返す。

- [ ] **Step 5: スキーマと数値検証を実装**

`lib/schemas.ts` に設計書 §5.2 の厳密な `.strict()` スキーマを追加する。内部スキーマは共通の `Item = {id,text}`、`ExplanationBase`、choice用 `wrongChoices` 必須、非choice用 `pitfalls` 任意を使い、`ObjectiveQuizSchema = z.discriminatedUnion("mode", [...])` を作る。`ObjectiveQuizSetSchema` は `.length(5)`、形式一意、`new Set(questions.map(q => skillForFormat(q.format))).size >= 3` を `superRefine` で検証する。

`lib/objective-grounding.ts` にNFKC・数字間カンマ除去・境界付き数字抽出・小数の正規化（先頭/末尾ゼロ除去）を実装し、`ungroundedNumbers` は `format === "data_reading"` のときだけ `prompt`・`material`・`options[].text`・`explanation.correct`・`wrongChoices[].reason`・`pitfalls` を検査する。

- [ ] **Step 6: 採点のテストを書く**

`tests/objective-grading.test.ts` に5モードのfixtureを用意し、`formatCorrectAnswer` の表示形式（choiceは選択肢本文、orderは `A → B → C`、classifyは `項目：分類` を ` / ` 連結、matchは `左：右` を ` / ` 連結、relationは `ノードA → ノードB：ラベル` を ` / ` 連結）と、`gradeObjectiveAnswer` の正解・不正解・未回答・モード不一致・部分的順序/分類/対応の不正解、`isObjectiveResponseComplete` の完全/不完全を検証する。

- [ ] **Step 7: 実行して失敗を確認**

Run: `npx vitest run tests/objective-quiz.test.ts tests/objective-grading.test.ts`
Expected: FAIL（`objective-grading.ts` が未実装）。

- [ ] **Step 8: `lib/objective-grading.ts` を実装**

`ObjectiveResponse` をmodeごとの判別union（`choice:{optionId}`, `order:{order:string[]}`, `classify:{assignments:Record<string,string>}`, `match:{pairs:Record<string,string>}`, `relation:{labels:Record<string,string>}`）で定義し、完全一致のみ正解とする。`isObjectiveResponseComplete` は全項目が埋まりIDが有効であることを確認する。

- [ ] **Step 9: 実行して合格を確認**

Run: `npx vitest run tests/objective-quiz.test.ts tests/objective-grading.test.ts`
Expected: PASS。

- [ ] **Step 10: コミット**

```bash
git add lib/objective-quiz.ts lib/objective-grading.ts lib/objective-grounding.ts lib/schemas.ts tests/objective-quiz.test.ts tests/objective-grading.test.ts
git commit -m "feat: add objective quiz schema, grading, and numeric grounding"
```

---

### Task 2: Dexie v4・D1 0004・同期・記事削除の永続化対応

**Files:**
- Modify: `lib/db.ts`
- Create: `db/migrations/0004_objective_quizzes.sql`
- Modify: `app/api/sync/route.ts`
- Modify: `lib/repo/articles.ts`
- Test: `tests/repo.test.ts`

**Interfaces:**
- Consumes: Task 1 の `ObjectiveQuiz` 型。
- Produces:
  - `DB_VERSION = 4`、`QuizEntry` の追加任意フィールド `format`, `mode`, `skill`, `payload`, `parentQuizId`, `origin`、`AttemptEntry.rootQuizId?`
  - `mapQuizRow` / `mapAttemptRow` が新列を任意にマップし、`quizPushParams` / `attemptPushParams` が新列を含む
  - `collectArticleDeletionTargets(articleId: string, quizzes: QuizEntry[], events: LearnEvent[]): { quizIds: string[]; eventIds: string[] }`（`lib/repo/articles.ts` からexport）
  - `deleteArticle` が記事・用語・対象クイズ・対象ルートイベントを1トランザクションで削除

- [ ] **Step 1: 永続化テストを書く（失敗確認用）**

`tests/repo.test.ts` を更新し、次を追加・変更する。
- `DB_VERSION === 4`、`db.tables` に既存ストアが残る。
- 旧 `QuizEntry` / `AttemptEntry` は新フィールドなしで読める。新規objective `QuizEntry` は `payload` などを保持できる。
- `0004_objective_quizzes.sql` に `format`, `mode`, `skill`, `parent_quiz_id`, `origin`, `payload_json`, `root_quiz_id`, `quiz_bank`, `content_key`, `payload_json`, `created_at` が含まれる。
- `mapQuizRow` は旧行で余計なキーを付けず、新列がある行では `format/mode/skill/parentQuizId/origin/payload` を返し、壊れた `payload_json` は `payload` を付けない。`mapAttemptRow` は `rootQuizId` を往復する。
- `quizPushParams` は末尾から `[format, mode, skill, parentQuizId, origin, payloadJson, userId]`、`attemptPushParams` は末尾が `[..., confidence, rootQuizId, userId]` になる。
- `collectArticleDeletionTargets("a1", ...)` が、a1のルートとその子、a1を出題元とする他ルートの子を削除対象にし、別記事ルートの `eventIds` は含めず、a1ルートの `learn-<id>` だけをイベント対象にする。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/repo.test.ts`
Expected: FAIL（新フィールド・マイグレーション・関数が未実装）。

- [ ] **Step 3: `lib/db.ts` を実装**

`DB_VERSION = 4`。`QuizEntry` に設計書 §5.2 の任意フィールドを追加し、`AttemptEntry` に `rootQuizId?: string` を追加する。Dexieの `version(4).stores` で既存ストアを維持し、`quizzes: "id, articleId, parentQuizId"` にする。`exportJSON`/`importJSON`/`clearAllData` の既存挙動は変えない。

- [ ] **Step 4: マイグレーションを作成**

`db/migrations/0004_objective_quizzes.sql` に次を書く（破壊的DROPなし）。

```sql
ALTER TABLE quizzes ADD COLUMN format TEXT;
ALTER TABLE quizzes ADD COLUMN mode TEXT;
ALTER TABLE quizzes ADD COLUMN skill TEXT;
ALTER TABLE quizzes ADD COLUMN parent_quiz_id TEXT;
ALTER TABLE quizzes ADD COLUMN origin TEXT;
ALTER TABLE quizzes ADD COLUMN payload_json TEXT;
CREATE INDEX IF NOT EXISTS idx_quizzes_parent ON quizzes(parent_quiz_id);
ALTER TABLE attempts ADD COLUMN root_quiz_id TEXT;
CREATE TABLE IF NOT EXISTS quiz_bank (
  content_key TEXT PRIMARY KEY,
  prompt_version TEXT NOT NULL,
  model TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

- [ ] **Step 5: `app/api/sync/route.ts` を実装**

GETのSELECTに新列を追加し、`mapQuizRow` は `format/mode/skill/parentQuizId/origin` を空でないときだけ付け、`payload_json` は `ObjectiveQuizSchema.safeParse` 成功時だけ `payload` に付ける（`JSON.parse`失敗・スキーマ不一致は無視）。`mapAttemptRow` は `rootQuizId` を空でない文字列のときだけ付ける。POSTのINSERT文・bind順を上記 Interfaces の順に合わせ、旧行と新規行の両方を保存できるようにする。`payload` はJSON文字列化してサイズ上限（100,000字）を超える場合は保存しない。

- [ ] **Step 6: 記事削除を実装**

`lib/repo/articles.ts` に `collectArticleDeletionTargets` を追加し、`deleteArticle` を `[db.articles, db.terms, db.quizzes, db.learnEvents]` のトランザクションにする。全クイズから対象IDを計算し、対象クイズと `learn-<rootId>` イベントを削除し、記事・用語を削除する。試行履歴は削除しない。

- [ ] **Step 7: 実行して合格を確認**

Run: `npx vitest run tests/repo.test.ts tests/quiz-essay.test.ts tests/grade-essay.test.ts`
Expected: PASS（既存の旧カード契約テストも維持）。

- [ ] **Step 8: コミット**

```bash
git add lib/db.ts db/migrations/0004_objective_quizzes.sql app/api/sync/route.ts lib/repo/articles.ts tests/repo.test.ts
git commit -m "feat: persist objective quizzes and review links in Dexie and D1"
```

---

### Task 3: 5問一括生成プロンプト・共有問題バンク・生成API

**Files:**
- Modify: `lib/prompts.ts`
- Create: `lib/quiz-bank.ts`
- Modify: `app/api/analyze/quiz/route.ts`
- Test: `tests/objective-generation.test.ts`
- Test: `tests/quiz-bank.test.ts`

**Interfaces:**
- Consumes: Task 1 の `ObjectiveQuizSetSchema`, `ObjectiveQuiz`, `ungroundedNumbers`、既存 `chatAndRecord`, `withSlot`, `cacheKey`, `hashArticle`, `STAGE_RETRY_SUFFIX`。
- Produces:
  - `QUIZ_PROMPT_VERSION = "quiz-v4-objective"`、`QUIZ_OBJECTIVE_SYSTEM`、`buildQuizMessages(source: string): {role:string; content:string}[]`
  - `lib/quiz-bank.ts`: `getQuizBank(key: string): Promise<unknown | null>`, `putQuizBank(entry: { key: string; promptVersion: string; model: string; payload: unknown }): Promise<void>`, `clearQuizBankMemoryForTests(): void`
  - `POST /api/analyze/quiz` の応答 `{ questions: ObjectiveQuiz[]; fromCache: boolean }`

- [ ] **Step 1: プロンプト・バンク・ルートのテストを書く（失敗確認用）**

`tests/objective-generation.test.ts`:
- `QUIZ_PROMPT_VERSION === "quiz-v4-objective"`、`buildQuizMessages("記事")` が system/user を返し、10形式名・5問・`data_reading` の数値禁止・解説項目・4択中心の指示を含む。
- `chatAndRecord` をモックし、`resolveRequestModel` など既存ルートのテストしやすい部分は実物またはモックを使う。
- 正常な5問JSONを1回返すと200・`questions.length===5`・`chatAndRecord` 1回、同じ本文の2回目は `fromCache:true` で0回。
- 1回目が壊れたJSON/スキーマ不一致、2回目が正常なら200・2回呼び出し・2回目のメッセージに修復指示が入る。2回とも不正なら502で `questions` を返さない。
- `data_reading` にソースにない数値が含まれる1回目は修復再試行へ進み、2回目が正しければ成功する。
- 旧essay形式だけの応答は拒否される。

`tests/quiz-bank.test.ts`:
- メモリのみで put/get と `clearQuizBankMemoryForTests` が動く。
- `getBinding` をモックしたフェイクD1で、put が `INSERT OR REPLACE INTO quiz_bank ...` を実行し、メモリをクリアしても get がD1から同じ payload を返す。D1のget失敗時はメモリへフォールバックする。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/objective-generation.test.ts tests/quiz-bank.test.ts`
Expected: FAIL。

- [ ] **Step 3: `lib/prompts.ts` を実装**

`QUIZ_PROMPT_VERSION` を `"quiz-v4-objective"` に変更し、`QUIZ_OBJECTIVE_SYSTEM` と `buildQuizMessages` を追加する。プロンプトには設計書 §5.1 の5枠バランス（1. `key_point|summary_accuracy`、2. `cause_order|root_cause|relation_sort`、3. `perspectives`、4. `data_reading|claim_evidence|fact_opinion_inference`、5. `solution_compare`）、5問・形式重複なし・スキル3種以上、記事外の事実/数値禁止、`data_reading` は記事にデータがある場合だけ数値も記事から使うこと、暗記クイズ禁止、各modeのJSON形・文字数上限、choiceの `wrongChoices` は全誤答肢分必須、非choiceは `pitfalls` 任意、`essayTip` と `background` を書くことを明記する。旧 `QUIZ_ESSAY_SYSTEM` / `buildQuizEssayMessages` は旧カード・旧テスト互換のため残してよいが、新ルートからは使わない。

- [ ] **Step 4: `lib/quiz-bank.ts` を実装**

`getBinding<D1Like>("DB")` があれば `quiz_bank` を読み書きし、失敗時はメモリMapへフォールバックする。`putQuizBank` は `JSON.stringify(payload)` が100,000字を超える場合は保存しない。D1がない環境ではメモリのみ。`clearQuizBankMemoryForTests` はMapをクリアする。サーバー専用モジュールとしてクライアントからimportしない。

- [ ] **Step 5: `app/api/analyze/quiz/route.ts` を書き換える**

既存の入力検証・モデル解決・ローカルOllama URL検証・エラー文言・`withSlot` は維持する。本文は先頭4000字（かつ `inputBudgetChars(env.contextLen)` 以内）をソースにし、キーを `cacheKey(hashArticle(source), model, QUIZ_PROMPT_VERSION)` とする。最初と `withSlot` 内で `getQuizBank(key)` を確認し、あれば検証して `fromCache:true` で返す。なければ `buildQuizMessages(source)` で1回生成し、`ObjectiveQuizSetSchema` と `ungroundedNumbers` を検証する。不正なら修復指示付きでもう1回だけ生成し、それでも不正なら `UNKNOWN_MESSAGE` で502。成功時は `putQuizBank` して `{ questions, fromCache:false }` を返す。`NUM_PREDICT = 4096`、`chatAndRecord` の `kind:"quiz"` を維持する。

- [ ] **Step 6: 実行して合格を確認**

Run: `npx vitest run tests/objective-generation.test.ts tests/quiz-bank.test.ts`
Expected: PASS。

- [ ] **Step 7: コミット**

```bash
git add lib/prompts.ts lib/quiz-bank.ts app/api/analyze/quiz/route.ts tests/objective-generation.test.ts tests/quiz-bank.test.ts
git commit -m "feat: generate five objective questions in one cached AI call"
```

---

### Task 4: 分析フック・記事保存フローを新5問へ接続

**Files:**
- Create: `lib/quiz-source.ts`
- Modify: `hooks/useAnalyze.ts`
- Modify: `app/analyze/page.tsx`
- Test: `tests/quiz-autosave.test.ts`

**Interfaces:**
- Consumes: Task 1 の `ObjectiveQuizSet`, `ObjectiveQuiz`, `skillForFormat`, `formatCorrectAnswer`、Task 3 の `/api/analyze/quiz` 応答。
- Produces:
  - `lib/quiz-source.ts`: `QUIZ_SOURCE_LIMIT = 4000`, `buildQuizSourceText(overview: Pick<Overview,"summary"|"points"|"background">, excerpts?: string[]): string`（`useAnalyze.ts` から再exportして既存importも維持）
  - `toQuizRecords(articleId: string, quiz: ObjectiveQuizSet, now?: Date): { quizzes: QuizEntry[]; events: LearnEvent[] }`
  - `fetchAndSaveQuizzes(articleId, overview, opts?: { model?: string; signal?: AbortSignal; excerpts?: string[] }): Promise<number>`

- [ ] **Step 1: テストを新仕様へ更新（失敗確認用）**

`tests/quiz-autosave.test.ts` のessay fixtureを5問objective fixture（Task 1の正常fixture）に置き換え、次を検証する。
- `QUIZ_SOURCE_LIMIT === 4000`、`buildQuizSourceText(overview, excerpts)` が抜粋・要約・要点・背景を含み4000字以内。抜粋が先頭に入り、長文でも4000字を超えない。
- `toQuizRecords("a1", parsed.data, before)` が5件の `type:"objective"` クイズと5件の `learn-` イベントを作る。各クイズに `format`, `mode`, `skill`, `payload`, `question === payload.prompt`, `answer === formatCorrectAnswer(payload)` があり、`parentQuizId` と `origin` は無い。イベントは `level:1`, `kind:"quiz"`, dueが24時間前後。
- `fetchAndSaveQuizzes("a1", overview, { model:"m", excerpts:["抜粋"] })` が `/api/analyze/quiz` を1回呼び、bodyの `text` に抜粋が含まれ、5問を `db.quizzes` と `db.learnEvents` に1トランザクションで保存する（`db.quizzes.toArray` は既存なしを返すモック）。
- API失敗時は書き込まずthrow。同一記事に既にobjectiveルートがあれば再取得せず件数を返す。
- `analyzeAndSave` 統合: 成功時 `quizCount:5`、記事保存を残す。`fromCache:true` の概要でも quiz API を呼び、サーバーが同じ5問を返せば新記事に5問保存する（AI再生成なし）。quiz失敗時は記事を残し `quizCount:0` と `quizError`。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/quiz-autosave.test.ts`
Expected: FAIL。

- [ ] **Step 3: `lib/quiz-source.ts` を実装**

`QUIZ_SOURCE_LIMIT = 4000`。抜粋を最大1500字まで先頭に置き、残り予算で `[summary, ...points, background]` を `\n\n` 連結して入れる。全体を4000字以内に切り、空要素は除く。`useAnalyze.ts` から名前を再exportする。

- [ ] **Step 4: `hooks/useAnalyze.ts` を実装**

`QuizEssay` 依存を `ObjectiveQuizSet` に置き換える。`toQuizRecords` は5件のobjectiveルートとイベントを作る。`fetchAndSaveQuizzes` は `buildQuizSourceText(overview, opts?.excerpts)` を送り、`ObjectiveQuizSetSchema.safeParse` 後に保存する。先頭で `db.quizzes.toArray()` を確認し、同じ `articleId` の `type==="objective" && !parentQuizId` が1件以上あれば再取得せずその件数を返す。`analyzeAndSave` では `const excerpts = buildExcerpts(text)` を保存とクイズ生成の両方に渡し、`if (!r.fromCache)` の生成スキップを廃止して、記事保存のたびに `fetchAndSaveQuizzes` を呼ぶ。キャンセル・失敗時の扱いは既存方針を維持する。

- [ ] **Step 5: `app/analyze/page.tsx` を実装**

`quizCount` 表示を「短時間復習 5問を保存しました（目安3〜5分）」にし、同じ状態メッセージ内に `/review` への `Link`「復習を始める」を置く。既存のエラー・再表示・抜粋表示は変えない。

- [ ] **Step 6: 実行して合格を確認**

Run: `npx vitest run tests/quiz-autosave.test.ts tests/analyze.test.ts tests/analyze2.test.ts`
Expected: PASS。

- [ ] **Step 7: コミット**

```bash
git add lib/quiz-source.ts hooks/useAnalyze.ts app/analyze/page.tsx tests/quiz-autosave.test.ts
git commit -m "feat: save objective quiz sets with article analysis"
```

---

### Task 5: 操作式回答UI・プログラム採点・不正解の自動保存

**Files:**
- Create: `components/ObjectiveQuestion.tsx`
- Create: `components/ObjectiveFeedback.tsx`
- Create: `lib/objective-attempts.ts`
- Create: `lib/review-queue.ts`
- Modify: `app/review/page.tsx`
- Modify: `app/page.tsx`
- Modify: `app/coach/page.tsx`
- Test: `tests/objective-ui.test.tsx`
- Test: `tests/objective-attempts.test.ts`

**Interfaces:**
- Consumes: Task 1 の `ObjectiveQuiz`, `ObjectiveResponse`, `gradeObjectiveAnswer`, `formatCorrectAnswer`, `isObjectiveResponseComplete`、ラベル関数、Task 2 の `QuizEntry`/`AttemptEntry`。
- Produces:
  - `components/ObjectiveQuestion.tsx`: default export props `{ quiz: ObjectiveQuiz; value: ObjectiveResponse | null; onChange: (value: ObjectiveResponse) => void; disabled?: boolean }`
  - `components/ObjectiveFeedback.tsx`: default export props `{ quiz: ObjectiveQuiz; correct: boolean; correctAnswer: string; nextDueAt: string }`
  - `lib/objective-attempts.ts`: `createObjectiveAttempt(input: { rootQuizId: string; rootArticleId: string; displayQuiz: QuizEntry & { type:"objective"; payload: ObjectiveQuiz }; response: ObjectiveResponse; currentLevel: number; now?: Date }): { attempt: AttemptEntry; event: LearnEvent; correct: boolean; correctAnswer: string; nextDueAt: string }`
  - `lib/review-queue.ts`: `rootQuizzes(quizzes: QuizEntry[]): QuizEntry[]`、`rootQuizIdForAttempt(attempt: Pick<AttemptEntry,"quizId"|"rootQuizId">, quizById: Map<string, QuizEntry>): string`、`attemptsForRoot(rootId: string, attempts: AttemptEntry[], quizById: Map<string, QuizEntry>): AttemptEntry[]`、`latestAttemptForRoot(rootId: string, attempts: AttemptEntry[], quizById: Map<string, QuizEntry>): AttemptEntry | null`
  - `lib/objective-attempts.ts` は `gradeObjectiveAnswer` 以外のfetch/APIを一切呼ばない。

- [ ] **Step 1: コンポーネントと純粋ロジックのテストを書く（失敗確認用）**

`tests/objective-ui.test.tsx`（jsdom）:
- `ObjectiveQuestion` のchoice: 選択肢タップで `{mode:"choice", optionId}` が通知され、`aria-pressed` が付く。
- order: 項目をA→B→Cの順にタップすると `order:["a","b","c"]`、選択済みAを再タップすると取り除かれる。ドラッグなしで操作できる。
- classify: 各項目に「事実／意見／推測」ボタンがあり、タップで `assignments` が更新される。
- match: 左をタップ→右をタップで `pairs[leftId]=rightId`、使用済み右は再選択不可、別の左へ付け替え可能。
- relation: 各矢印にラベルボタンがあり、タップで `labels[edgeId]` が更新される。
- `ObjectiveFeedback`: 正解/不正解、正しい答え、`explanation.correct`、`wrongChoices` の全理由、`pitfalls`、`essayTip`、`background`、スキル表示（`skillLabel`）が表示される。

`tests/objective-attempts.test.ts`:
- ルート問題に正解（level1）→ `event.level=2`、dueは3日後、`attempt.quizId=root.id`、`attempt.rootQuizId=root.id`、score100。
- 子問題に不正解（level2）→ `event.id=learn-<root.id>`、`event.articleId=root.articleId`、`event.level=1`、dueは1日後、`attempt.quizId=child.id`、`attempt.articleId=child.articleId`、`attempt.rootQuizId=root.id`、score0、reasonは解説の `correct`。
- `rootQuizzes` が子問題（`parentQuizId` あり）を除外する。
- `rootQuizIdForAttempt` は `rootQuizId` 優先、旧試行は `quizId` の親子からフォールバックする。`attemptsForRoot` はルート自身と全子問題の試行を返し、`latestAttemptForRoot` は最新の1件を返す。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/objective-ui.test.tsx tests/objective-attempts.test.ts`
Expected: FAIL。

- [ ] **Step 3: コンポーネントを実装**

`ObjectiveQuestion.tsx` は5モードを切り替え、すべて `<button type="button">` のタップ操作にする。最小44px高（例: `min-h-11`）、横スクロールなし、選択状態は `aria-pressed` と番号・チェックで示す。orderは選択順配列を管理し、項目タップで追加/削除する。matchは選択中の左IDを状態に持ち、右タップで割当。relationはedgeごとのボタン。`value` が親から変わったら表示を合わせる。

`ObjectiveFeedback.tsx` は `role="status"` の結果カードで、表示順を「正解/不正解 → 正しい答え → なぜ（correct）→ 他の選択肢/間違いやすい点 → 小論文で応用できる考え方（essayTip）＋スキル → 関連する背景知識（一般知識である旨）→ 次回日時」にする。

- [ ] **Step 4: `lib/objective-attempts.ts` と `lib/review-queue.ts` を実装**

`createObjectiveAttempt` は `gradeObjectiveAnswer` で採点し、既存 `nextLevel` / `nextReview` を使って `LearnEvent` と `AttemptEntry` を作る。`attempt.at` は `now.toISOString()`、`event.dueAt` と戻り値 `nextDueAt` は同じISO文字列。`review-queue.ts` は `rootQuizzes`（`parentQuizId` が無いものだけ）と、`rootQuizIdForAttempt`（`rootQuizId` 優先、未設定なら `quizById.get(quizId)?.parentQuizId ?? quizId`）、`attemptsForRoot`、`latestAttemptForRoot` を実装する。

- [ ] **Step 5: `app/review/page.tsx` にobjective経路を追加**

- キュー、未復習数、進捗は `rootQuizzes(quizzes)` を使う。試行済み判定は `attemptsForRoot(q.id, attempts, quizById)` が1件以上あるかで行い、子問題への解答をルートの解答として数える（`attempts.some(a => a.quizId === q.id)` のままにしない）。`stats` のdue計算もルートのみ・同じ判定にする。
- 回答状態に `objectiveResponses: Record<string, ObjectiveResponse | null>` を追加する（既存の文字列 `answers` は旧カード用に残す）。
- `handleAnswer` の先頭で objective判定（`currentQuiz.type === "objective"` かつ `payload` があり `ObjectiveQuizSchema.safeParse` 成功）を行い、未完了なら「すべての項目に回答してください。」を表示して戻る。完了なら `handleObjectiveAnswer` を呼ぶ。
- `handleObjectiveAnswer` は `createObjectiveAttempt` の結果を `db.attempts.put` / `db.learnEvents.put` で1トランザクション保存し、stateへ反映する。`results[currentQuiz.id]` に `{ kind:"objective", displayQuiz: currentQuiz, payload: currentQuiz.payload, response, correct, correctAnswer, nextDueAt }` を保存する。** `/api/analyze/grade` は呼ばない **。通知は正解なら「正解です。次回は…」、不正解なら「不正解です。間違いを復習に保存しました。次回は…」。
- 描画: objectiveでは `ObjectiveQuestion` を出し、回答ボタンは `isObjectiveResponseComplete` が真かつ採点中でないときだけ有効。結果は `ObjectiveFeedback` に `payload` を渡して出す。ヘッダーに `formatLabel(quiz.format)` と `skillLabel(quiz.skill)` を表示する。旧カード（essay/choice/truefalse/short）の分岐・採点・textarea・AI採点・知識自動保存は変えない。
- 結果表示の後「次の問題へ」で `advanceAfterAnswer`、`あとで解く` で `advanceAfterSkip` を従来どおり使う。

- [ ] **Step 6: ホーム・コーチの件数をルート限定にする**

`app/page.tsx` と `app/coach/page.tsx` のクイズdue計算で `rootQuizzes(quizzes)` と `attemptsForRoot` を使う（子問題を未復習数に数えず、子問題への解答をルートの解答として扱う）。既存の試行履歴・記事表示は変えない。

- [ ] **Step 7: 実行して合格を確認**

Run: `npx vitest run tests/objective-ui.test.tsx tests/objective-attempts.test.ts tests/review-session.test.ts tests/srs.test.ts`
Expected: PASS。

- [ ] **Step 8: コミット**

```bash
git add components/ObjectiveQuestion.tsx components/ObjectiveFeedback.tsx lib/objective-attempts.ts lib/review-queue.ts app/review/page.tsx app/page.tsx app/coach/page.tsx tests/objective-ui.test.tsx tests/objective-attempts.test.ts
git commit -m "feat: add tap-only objective quiz UI and local grading"
```

---

### Task 6: 転用問題API・純粋な転用選択・クライアント解決

**Files:**
- Modify: `lib/prompts.ts`
- Create: `app/api/analyze/transfer/route.ts`
- Create: `lib/review-transfer.ts`
- Create: `lib/review-transfer-client.ts`
- Test: `tests/objective-transfer.test.ts`
- Test: `tests/review-transfer.test.ts`

**Interfaces:**
- Consumes: Task 1 の `ObjectiveQuizSchema`, `ObjectiveQuiz`, `ungroundedNumbers`, `formatCorrectAnswer`, `skillForFormat`、Task 2 の `QuizEntry`/`AttemptEntry`、Task 3 の `quiz-bank`, `chatAndRecord`, `withSlot`, `cacheKey`, `hashArticle`、Task 5 の `rootQuizIdForAttempt`, `attemptsForRoot`, `latestAttemptForRoot`。
- Produces:
  - `lib/review-transfer.ts` の `TransferArticle` 型 `{ id: string; title: string; savedAt?: string; summary?: string; points?: string[]; excerpt?: string[] }`
  - `QUIZ_TRANSFER_PROMPT_VERSION = "quiz-transfer-v1"`、`buildQuizTransferMessages(input: { format: ObjectiveQuizFormat; sourceQuestion: string; candidates: { id: string; text: string }[] }): {role:string; content:string}[]`
  - `POST /api/analyze/transfer` request `{ format, sourceQuestion, candidates: {id,text}[] (1〜3), model? }` → response `{ candidateId: string; question: ObjectiveQuiz; fromCache: boolean }`
  - `lib/review-transfer.ts`:
    - `isObjectiveQuiz(quiz: QuizEntry | null | undefined): quiz is QuizEntry & { type: "objective"; payload: ObjectiveQuiz }`
    - `shouldTransferOnReview(rootId: string, attempts: AttemptEntry[], quizById: Map<string, QuizEntry>): boolean`
    - `pickExistingChild(root: QuizEntry, quizzes: QuizEntry[], attempts: AttemptEntry[]): QuizEntry | null`
    - `pickReusableRoot(root: QuizEntry, quizzes: QuizEntry[], attempts: AttemptEntry[]): QuizEntry | null`
    - `buildTransferCandidates(root: QuizEntry, articles: TransferArticle[], quizzes: QuizEntry[], limit?: number): { id: string; articleId: string; text: string }[]`
    - `createChildQuizRecord(input: { root: QuizEntry; targetArticleId: string; payload: ObjectiveQuiz; origin: "transfer" | "reuse"; now?: Date }): QuizEntry`
  - `lib/review-transfer-client.ts`: `resolveReviewQuiz(root: QuizEntry, context: { quizzes: QuizEntry[]; attempts: AttemptEntry[]; articles: TransferArticle[]; fetchImpl?: typeof fetch; saveChild?: (quiz: QuizEntry) => Promise<void> }): Promise<{ quiz: QuizEntry; usedTransfer: boolean; fallbackReason: string | null }>`

- [ ] **Step 1: 転用APIと純粋ロジックのテストを書く（失敗確認用）**

`tests/objective-transfer.test.ts`:
- `QUIZ_TRANSFER_PROMPT_VERSION === "quiz-transfer-v1"`、メッセージに候補ID・同一候補だけを使う指示・形式一致・数値禁止が入る。
- `/api/analyze/transfer` に有効な `format:"data_reading"` と候補 `c1`（数値なし）/`c2`（「売上は1000億円」）を送り、モックAIが `candidateId:"c2"` と数値1000を含む正しいquestionを返すと200。AI1回。
- 同じ入力の2回目はバンクから返りAI0回（`fromCache:true`）。
- `candidateId` が候補にない、questionの `format` が要求と違う、`c2` にない数値を含む場合は修復再試行1回→駄目なら502。
- 入力候補0件・4件・空文字・不正formatは400。

`tests/review-transfer.test.ts`:
- `shouldTransferOnReview` は最新が不正解のときだけtrue（ルート自身と子問題の試行をまとめて判定）。
- `pickExistingChild` は未解答の子を優先し、全員解答済みなら最終試行が最も古い子を返す。
- `pickReusableRoot` は同format・別記事・同promptでないobjectiveルートを返し、子問題は返さない。
- `buildTransferCandidates` は元記事を除外し最大3件、`id` は `c1..c3`、各textは1500字以内、要約等が空の記事は除外する。
- `createChildQuizRecord` は `type:"objective"`, `parentQuizId:root.id`, `origin`、`skill`、`payload`、`answer` を設定し、`LearnEvent` は作らない。
- `resolveReviewQuiz`: 最新正解→元問題・fetchなし／既存子→子・fetchなし／既存問題複製→`origin:"reuse"` の子を `saveChild`・fetchなし／候補あり＋API成功→`origin:"transfer"` の子を保存し `candidateId` から記事IDを対応付け／候補なし・API失敗・応答不正→元問題とフォールバック文言を返す。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/objective-transfer.test.ts tests/review-transfer.test.ts`
Expected: FAIL。

- [ ] **Step 3: 転用プロンプトとAPIを実装**

`lib/prompts.ts` に `QUIZ_TRANSFER_PROMPT_VERSION` と `QUIZ_TRANSFER_SYSTEM` / `buildQuizTransferMessages` を追加する。プロンプトは「候補は1つだけ選び、混ぜない」「`candidateId` を返す」「要求形式とmodeを守る」「記事（選んだ候補）にない事実・数値を出さない」「元問題の単純コピーにしない」「1問のみ」を指示する。

`app/api/analyze/transfer/route.ts` は既存quiz routeと同じ入力・モデル・ローカルURL検証・`withSlot`・エラー処理を使い、候補ID重複禁止・各text≤1500・合計≤4000を検証する。バンクキーは `cacheKey(hashArticle(JSON.stringify([format, sourceQuestion, candidates.map(c=>[c.id,c.text])])), model, QUIZ_TRANSFER_PROMPT_VERSION)`。バンク値は `{ candidateId, question }`。AI出力は `{ candidateId: string, question: ObjectiveQuiz }` として検証し、`candidateId` が候補に存在、`question.format===format`、`question.prompt.trim()!==sourceQuestion.trim()`、選ばれた候補本文に対する `ungroundedNumbers(question, chosenText).length===0` を満たすこと。不正なら修復再試行1回、駄目なら偽問題を返さず502。成功時はバンク保存して返す。

- [ ] **Step 4: `lib/review-transfer.ts` を実装**

Task 5 の `rootQuizIdForAttempt` / `attemptsForRoot` / `latestAttemptForRoot` をimportし、設計書 §5.6 の順序を純粋関数で実装する。`pickReusableRoot` は候補が同記事・同promptを除外し、未解答を優先する。`buildTransferCandidates` は `TransferArticle` を受け取り `savedAt` 降順で最大3件にし、`id` を `c1..` とし、テキストは `summary`、`points`、`excerpt` を連結して1500字以内。`createChildQuizRecord` は `format/mode/skill/payload` と `answer=formatCorrectAnswer(payload)` を設定し、`origin` を渡された値にする。

- [ ] **Step 5: `lib/review-transfer-client.ts` を実装**

`resolveReviewQuiz` は `isObjectiveQuiz` でない・最新試行が正解・未試行なら元問題を返す。不正解なら `pickExistingChild` → `pickReusableRoot`（子を作成して `saveChild` 既定は `db.quizzes.put`）→ `buildTransferCandidates` の順。APIには `{ format: root.format, sourceQuestion: root.question, candidates: candidates.map(({id,text})=>({id,text})) }` をPOSTし、応答の `candidateId` を候補Mapで記事IDへ変換、`ObjectiveQuizSchema.safeParse` と `format` 一致を確認して `createChildQuizRecord({ root, targetArticleId, payload, origin: "transfer" })` を保存する。例外・候補なし・応答不正は元問題と設計書のフォールバック文言を返す。

- [ ] **Step 6: 実行して合格を確認**

Run: `npx vitest run tests/objective-transfer.test.ts tests/review-transfer.test.ts tests/objective-generation.test.ts`
Expected: PASS。

- [ ] **Step 7: コミット**

```bash
git add lib/prompts.ts app/api/analyze/transfer/route.ts lib/review-transfer.ts lib/review-transfer-client.ts tests/objective-transfer.test.ts tests/review-transfer.test.ts
git commit -m "feat: generate or reuse cross-article transfer questions for review"
```

---

### Task 7: 復習画面へ転用解決を統合し、全体を検証

**Files:**
- Modify: `app/review/page.tsx`
- Test: `tests/review-objective-page.test.tsx`（jsdom。重すぎる場合は既存の `tests/objective-ui.test.tsx` と `tests/review-transfer.test.ts` に統合してよい）
- Test: 既存全テスト

**Interfaces:**
- Consumes: Task 5 の `ObjectiveQuestion`, `ObjectiveFeedback`, `createObjectiveAttempt`, Task 6 の `resolveReviewQuiz`。
- Produces: 最終的な `/review` 画面のobjective復習フロー（ルートSRS＋転用子問題表示＋フォールバック＋旧カード共存）。

- [ ] **Step 1: 復習画面の統合テストを書く（失敗確認用）**

jsdomで `ReviewPage` を描画し、`db.quizzes` / `db.attempts` / `db.learnEvents` / `db.articles` / `db.transaction` をモックする。ルートobjective問題が不正解履歴＋期限到来で、別記事に同formatのobjective問題がある状態を用意する。画面に「別記事の類題」と別記事の問題文が表示され、選択肢をタップ→回答すると、`/api/analyze/grade` を含むAI採点fetchが呼ばれず、保存される `AttemptEntry` が `quizId=子ID`, `rootQuizId=ルートID`、`LearnEvent` が `learn-<ルートID>` であることを検証する。転用が作れないケースでは元問題が表示され、フォールバック文言が出ることも検証する。DOMモックが難しい場合は、ページから呼ぶ純粋な表示解決関数を切り出して同じ契約を検証してよいが、ページの分岐が未検証のまま残らないようにする。

- [ ] **Step 2: 実行して失敗を確認**

Run: `npx vitest run tests/review-objective-page.test.tsx`
Expected: FAIL。

- [ ] **Step 3: `app/review/page.tsx` を統合実装**

- 現在のセッション項目 `currentQuiz`（ルート）と、実際に表示する `displayQuiz` を分ける。`displayQuiz` の解決は現在IDが変わったときに行い、`resolveReviewQuiz(currentQuiz, { quizzes, attempts, articles })` を呼ぶ。`ArticleLite` に `savedAt: string` を追加し、`articles` は `TransferArticle` を満たす形で渡す。解決中は「類題を準備中…」を表示し、回答ボタンを無効化する。解決結果が子問題なら「別記事の類題」、出題記事タイトル、元記事タイトルを表示する。`fallbackReason` があれば notice に表示する。
- 回答UI・フィードバックは `displayQuiz` のpayloadを使う。`ObjectiveQuestion` の `value` はセッション項目 `currentQuiz.id` をキーに保持し、`handleObjectiveAnswer` には `rootQuiz=currentQuiz`, `displayQuiz`, `response` を渡す。`createObjectiveAttempt` の戻り値で `attempt.quizId=displayQuiz.id`, `attempt.rootQuizId=currentQuiz.id`、`event.id=learn-${currentQuiz.id}` を保存し、結果は `results[currentQuiz.id]` に `{ kind:"objective", displayQuiz, payload: displayQuiz.payload, response, correct, correctAnswer, nextDueAt }` として入れる。`ObjectiveFeedback` には `displayQuiz.payload` を渡す。
- 解答保存後に effect が再実行されて転用を重複生成しないよう、解決の再実行はセッション項目の移動時だけにする（`currentId` と周回位置をキーにする）。「次の問題へ」「あとで解く」は従来どおりルートIDで進める。
- 旧カード（essay/choice/truefalse/short）は `currentQuiz` のまま従来UI・採点・AI採点・知識保存を通す。

- [ ] **Step 4: 実行して合格を確認**

Run: `npx vitest run tests/review-objective-page.test.tsx tests/objective-ui.test.tsx tests/objective-attempts.test.ts tests/review-transfer.test.ts`
Expected: PASS。

- [ ] **Step 5: 全体テストと型検査**

Run: `npm test`
Expected: 全テストファイル PASS（旧essayスキーマ・採点・知識・マップ・履歴・同期テストを含む）。

Run: `npm run typecheck`
Expected: エラーなしで終了。

- [ ] **Step 6: コミット**

```bash
git add app/review/page.tsx tests/review-objective-page.test.tsx tests/objective-ui.test.tsx
git commit -m "feat: integrate transfer review questions into review session"
```

---

## 実行後のデリバリー（コントローラー作業）

- Task 7 完了後、`npm test` と `npm run typecheck` を再実行し、`npx opennextjs-cloudflare build` が成功することを確認する。
- `npx wrangler d1 migrations apply newsbrain --remote` で `0004_objective_quizzes.sql` を適用してから `npx wrangler deploy` する。
- `https://newsbrain.kiiko2641.workers.dev` で主要画面・APIを確認する。実AIでの5問生成品質は、無料枠と認証状況を確認して可能な範囲で1記事試し、未確認項目は「未確認」と明記する。
- `main` へpushし、公開URL確認まで完了させる（AGENTS.md）。
