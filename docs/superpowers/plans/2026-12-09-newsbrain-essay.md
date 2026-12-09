# NewsBrain 小論文対策化 実装計画

> **自律ワーカー向け：** 必須サブスキル：`superpowers:subagent-driven-development`（推奨）または `superpowers:executing-plans` を使って、この計画をタスクごとに実装すること。手順はチェックボックス（`- [ ]`）形式で管理する。

**目標：** 暗記5問→小論文3問（問題発見／多角分析／解決策）＋2-call採点（0〜4点×3〜4観点）＋自動知識蓄積へ切替え、検証先行でA/B/Cを確定する。

**方針：** G1問題＋ルーブリック生成（1 call）→ G2ドラフト採点＋統合検証（2 calls/回答）→知識自動生成（1 call・遅延）。既存 Dexie/D1・SRS・quota・cache・withSlot を温存し、旧カード読解のみ残す。

**技術構成：** Next.js App Router, TypeScript, Zod, Dexie v3, D1, Workers AI (Gemma 4 26B / GPT-OSS 120B / GLM-4.7 Flash), vitest.

**設計書：** `docs/superpowers/specs/2026-12-09-newsbrain-essay-design.md`

## 全体制約

- AIは allowlist のみ：`@cf/google/gemma-4-26b-a4b-it`（既定）／`@cf/openai/gpt-oss-120b`／`@cf/zai-org/glm-4.7-flash`。`isBlockedPaidModel` 遮断、有料モデル自動切替禁止。
- 新規有料API・有料サービス追加禁止。秘密鍵を画面・ログに出さない。
- 無料枠 `DAILY_FREE_NEURONS=10_000`、枯渇時は429＋「本日の無料枠を使い切りました。翌09:00(JST)以降に再試行してください。」、binding欠落時は502＋CLOUD_DOWN文言。
- 同時実行1（`withSlot` でG2の2 callsを一括）、timeoutはcall毎120_000ms、修復再試行はcall毎1回まで、24hキャッシュ（key=hash＋model＋prompt version）。
- 1回答あたり採点2 calls＋知識1 call（遅延・キャッシュ命中時は0）。記事本文・会話履歴の重複送信禁止。前方chunk優先＋`inputBudgetChars` 再利用。
- 復習SRS: level1=翌日／2=3日後／3=7日後／4以上=30日後、正解で+1（上限5）・不正解で1に戻す。保留時はlevel不変・due翌日・集計除外。
- 日本語UI、「AIによる練習用評価」注記、SFC公式基準・合否予測の表示禁止。旧choice/truefalse/shortカードは読めるまま残し、新規生成は停止。
- `npm test`→`npm run typecheck`→`npx opennextjs-cloudflare build`→`npx wrangler deploy`→公開URL確認。スマホ1問完走。

## 壊れやすい点（レビュー観点）

- 長文入力（3000字超の記事抜粋）が予算超過で切詰められてもJSONが壊れない → Task 4の予算テストが担保。
- thinkingモデルが `content=null`＋`reasoning` にJSONを出す → Task 5の抽出フォールバックテストが担保。
- 保留回答が正答率・苦手分野集計に混入する → Task 8の除外テストが担保。
- 回答全文・記事全文が知識生成に再送され privacy/Neurons を浪費する → Task 7の要点のみ送信テストが担保。
- 2 calls連続で `withSlot` 解放漏れ・二重課金が起きる → Task 5の排他・課金テストが担保。

---

## ファイル構成

- `lib/schemas.ts` — Zod契約の正本。QuizEssay／GradeEssay／Knowledge を追加し、旧契約は旧カード用に残す。
- `lib/prompts.ts` — system文面の正本。`QUIZ_ESSAY_SYSTEM (quiz-v3-essay)`／`GRADE_ESSAY_DRAFT/SYNTH (grade-v2-essay)`／`KNOWLEDGE_SYSTEM (knowledge-v1)` を追加。
- `lib/essay.ts` (新規・クライアント安全) — kind→axes既定割付、合計/満点計算、pass判定（平均2.0）、保留判定、excerpt圧縮（800字）。
- `lib/db.ts` — Dexie v2→v3：`quizzes` に `kind?/axes?/rubricHints?`、`attempts` に `hold?/total?/max?/confidence?`、`essayKnowledge` 新store。
- `db/migrations/0003_essay.sql` (新規) — D1：quizzes列追加＋attempts列追加＋`essay_knowledge` 新表＋user_id列。
- `app/api/analyze/quiz/route.ts` — essay専用生成に切替（旧分岐削除、旧パーサは残さない：読解はクライアントの表示分岐で対応）。
- `app/api/analyze/grade/route.ts` — essay 2-call化（draft→synth、軸差≧2でhold）。
- `app/api/analyze/knowledge/route.ts` (新規) — 知識1 call生成。
- `app/api/sync/route.ts` — 新列・新表のpull/push対応。
- `hooks/useAnalyze.ts` — `toQuizRecords` のessay対応、`fetchAndSaveQuizzes` のessay送信。
- `app/review/page.tsx` — essay表示（種別バッジ・textarea・内訳・6フィード・信頼度／保留）＋保留集計除外。
- `app/library/*` 既存詳細 — 知識節の表示（既存ファイルに節追加のみ）。
- `tests/quiz-essay.test.ts, tests/grade-essay.test.ts, tests/knowledge.test.ts` (新規) — 上記の純粋契約テスト。
- `docs/superpowers/specs/2026-12-09-newsbrain-essay-validation.md` (Task 3成果物) — 12ケース生採点＋A/B/C暫定 verdict。

---

### タスク 1: Essay問題契約（schemas＋prompts純粋部）

**ファイル：**
- 変更： `lib/schemas.ts`
- 変更： `lib/prompts.ts`
- テスト： `tests/quiz-essay.test.ts` (新規)
- 変更： `lib/essay.ts` (新規：kind→axes割付＋excerpt圧縮のみ)

**入出力：**
- 入力： 既存 `QUIZ_TYPES`, `Overview` 型。
- 出力：
  - `export const ESSAY_KINDS = ["discovery","analysis","proposal"] as const; export type EssayKind = ...`
  - `export const ESSAY_AXES = ["essence","logic","multi","originality","evidence","solution"] as const`
  - `export const QuizEssaySchema = z.object({ questions: z.array(...).length(3) })`（各 `{kind: EssayKind, question: ≤300字, axes: 3-4件・重複なし, rubricHints: Record<axis, ≤200字>}`、kind被り2件まで）
  - `export const QUIZ_PROMPT_VERSION = "quiz-v3-essay"`（上書き：旧quiz-v2は削除）
  - `export function buildQuizEssayMessages(source: string): {role:string;content:string}[]`
  - `export function axesForKind(kind: EssayKind): EssayAxis[]` — discovery=`[essence,logic,evidence]`、analysis=`[essence,multi,evidence]`、proposal=`[essence,logic,evidence,solution]`（＋originalityは加点用にhintsのみ）
  - `export function compressExcerpt(text: string, limit=800): string`

- [ ] **手順 1: Write the failing test**

```ts
// tests/quiz-essay.test.ts
import { describe, expect, it } from "vitest";
import { QuizEssaySchema } from "../lib/schemas";
import { axesForKind, compressExcerpt } from "../lib/essay";
describe("quiz essay contract", () => {
  it("3問・axes 3-4・kind被り2件まで", () => {
    const ok = { questions: [
      { kind: "discovery", question: "Q1", axes: ["essence","logic","evidence"], rubricHints: { essence: "h", logic: "h", evidence: "h" } },
      { kind: "analysis", question: "Q2", axes: ["essence","multi","evidence"], rubricHints: { essence: "h", multi: "h", evidence: "h" } },
      { kind: "proposal", question: "Q3", axes: ["essence","logic","evidence","solution"], rubricHints: { essence: "h", logic: "h", evidence: "h", solution: "h" } },
    ]};
    expect(QuizEssaySchema.safeParse(ok).success).toBe(true);
  });
  it("axes割付と圧縮", () => {
    expect(axesForKind("proposal")).toEqual(["essence","logic","evidence","solution"]);
    expect(compressExcerpt("a".repeat(2000)).length).toBeLessThanOrEqual(800);
  });
});
```

- [ ] **手順 2: Run test to verify it fails**

Run: `npm test -- tests/quiz-essay.test.ts`
Expected: FAIL with "QuizEssaySchema not defined / axesForKind not defined"

- [ ] **手順 3: Implement `QuizEssaySchema`, `ESSAY_KINDS/AXES`, `QUIZ_PROMPT_VERSION="quiz-v3-essay"`, `QUIZ_ESSAY_SYSTEM＋buildQuizEssayMessages`, `axesForKind＋compressExcerpt`**

暗記禁止・正解唯一禁止・感想のみ禁止・無理なAI結び付け禁止を system に明記。旧 `QUIZ_SYSTEM/quiz-v2` 生成文面は削除する（旧回答の読解は review 側の表示分岐で行い、ここには残さない）。

- [ ] **手順 4: Run test to verify it passes**

Run: `npm test -- tests/quiz-essay.test.ts`
Expected: PASS

- [ ] **手順 5: Commit**

```bash
git add lib/schemas.ts lib/prompts.ts lib/essay.ts tests/quiz-essay.test.ts
git commit -m "feat: add essay quiz contract quiz-v3-essay"
```

### タスク 2: Essay採点契約（2-call schemas＋prompt＋集計純粋部）

**ファイル：**
- 変更： `lib/schemas.ts`
- 変更： `lib/prompts.ts`
- 変更： `lib/essay.ts`
- テスト： `tests/grade-essay.test.ts` (新規)

**入出力：**
- 入力： Task 1 の `ESSAY_AXES, axesForKind`.
- 出力：
  - `export const GradeEssayDraftSchema = z.object({ axisScores: z.array(z.object({ axis: z.enum(ESSAY_AXES), score: z.number().int().min(0).max(4), reason: z.string().min(1).max(120), quote: z.string().max(120).optional() })), hallucinationFlags: z.array(z.string()).max(5), articleUse: z.enum(["あり","なし"]) })`
  - `export const GradeEssaySchema = z.object({ axisScores: ..., total: z.number().int(), max: z.number().int(), strengths: z.string(), improvements: z.string(), howToImprove: z.string(), deeper: z.string(), improvedExample: z.string().max(600), confidence: z.enum(["high","medium","low"]), hold: z.boolean(), holdReason: z.string().optional() })`
  - `export const GRADE_PROMPT_VERSION = "grade-v2-essay"`
  - `export function totalOf(scores: {score:number}[]): number`, `export function maxOf(axes: string[]): number { return axes.length*4 }`, `export function isPassingEssay(total:number,max:number): boolean { return max>0 && total/max >= 0.5 }`（平均2.0相当）
  - `export function shouldHold(draft:number[], synth:number[]): boolean { return draft.some((d,i)=>Math.abs(d-(synth[i]??d))>=2) }`
  - `export function buildGradeEssayDraftMessages(...): ...`, `export function buildGradeEssaySynthMessages(...): ...`（7禁止：長さ加点・短文減点・異視点減点・奇抜混同・記事外補完・良い解釈・自信過剰を明記）

- [ ] **手順 1: Write the failing test**

```ts
// tests/grade-essay.test.ts
import { describe, expect, it } from "vitest";
import { GradeEssayDraftSchema, GradeEssaySchema } from "../lib/schemas";
import { isPassingEssay, maxOf, shouldHold, totalOf } from "../lib/essay";
describe("grade essay contract", () => {
  it("合計・満点・合否と保留判定", () => {
    expect(totalOf([{score:3},{score:2},{score:2}])).toBe(7);
    expect(maxOf(["a","b","c"])).toBe(12);
    expect(isPassingEssay(8,12)).toBe(true);
    expect(isPassingEssay(5,12)).toBe(false);
    expect(shouldHold([3,3],[3,1])).toBe(true);
    expect(shouldHold([3,3],[3,2])).toBe(false);
  });
  it("draft/synth schema", () => {
    const d = { axisScores: [{axis:"essence",score:3,reason:"主張と根拠が対応"}], hallucinationFlags: [], articleUse: "あり" as const };
    expect(GradeEssayDraftSchema.safeParse(d).success).toBe(true);
  });
});
```

- [ ] **手順 2: Run test to verify it fails**

Run: `npm test -- tests/grade-essay.test.ts`
Expected: FAIL with missing exports

- [ ] **手順 3: Implement schemas, prompts, `totalOf/maxOf/isPassingEssay/shouldHold`, draft＋synth builders**

旧0-100 `GRADE_SYSTEM/GradeSchema` は旧カード用に残す。新 system には0〜4定義（0=該当なし/大誤解〜4=本質＋独創＋多角）と自信度・保留条件を明記。

- [ ] **手順 4: Run test to verify it passes**

Run: `npm test -- tests/grade-essay.test.ts`
Expected: PASS

- [ ] **手順 5: Commit**

```bash
git add lib/schemas.ts lib/prompts.ts lib/essay.ts tests/grade-essay.test.ts
git commit -m "feat: add essay grade contract grade-v2-essay"
```

### タスク 3: PART1 12ケース生検証＋A/B/C暫定 verdict（ゲート）

**ファイル：**
- 新規： `docs/superpowers/specs/2026-12-09-newsbrain-essay-validation.md`
- 新規： `scripts/essay-validation/fixtures.json`（12回答雛形＋期待ランク）
- 新規： `scripts/essay-validation/run.mjs`（本番APIを叩く手動runner、秘密鍵出力なし）
- テスト： 手動検証（vitestではなく本番実測＋人間○△×照合）

**入出力：**
- 入力： Task 1/2 の契約、本番 `https://newsbrain.kiiko2641.workers.dev`、直近記事2〜3本の抜粋（各800字以内）。
- 出力： validation doc（モデル名・版・12ケース素点・再採点分散・長短逆転有無・異視点減点有無・捏造有無・理由一致・人間一致・A/B/C verdict＋推定Neurons/1回答）。

- [ ] **手順 1: Write fixtures（失敗条件を先に固定）**

12件：優良／根拠不足／一般論／独創＋説明不足／短本質／長冗長／事実誤読／別視点優良／実現性不足／本質逸脱＋予備2件。期待：優良≧10/12系、本質逸脱・事実誤読≦6/12系、短本質＞長冗長、別視点優良の減点なし。

- [ ] **手順 2: Run live grading on prod to verify behavior**

Run: `node scripts/essay-validation/run.mjs --prod https://newsbrain.kiiko2641.workers.dev --model-grade @cf/openai/gpt-oss-120b --repeat 3`
Expected: 各回答の3回再採点の最大差、Neurons（`usage.measured` 優先・なければ `estimateNeurons`）、hallucinationFlags を記録。同一回答の再採点最大差≦2が目安。検証のみでDBに書かない。

- [ ] **手順 3: Implement verdict in validation doc**

A=分離＋再現＋fairness＋非捏造が概ね満たせる→点数表示可。B=一部不安定→参考点＋信頼度＋保留。C=分離不可・捏造多発→定性のみ。人間確認が薄い箇所は全て「暫定」と表記。未実施を済みと書かない。

- [ ] **手順 4: Verify report completeness**

Run: 目視で9項目（モデル名・版／12素点／分散／長短／異視点／捏造／理由一致／人間一致／Neurons・calls数）が埋まっていること。
Expected: 欠落なし、暫定表記あり。

- [ ] **手順 5: Commit**

```bash
git add docs/superpowers/specs/2026-12-09-newsbrain-essay-validation.md scripts/essay-validation/
git commit -m "docs: add PART1 live grading validation and A/B/C verdict"
```

注意：このTaskの verdict が C の場合、Task 4以降は定性のみ（C方式）に切替える。Bの場合は信頼度／保留付きで進める。

### タスク 4: 問題生成の essay 切替（server＋save path）

**ファイル：**
- 変更： `app/api/analyze/quiz/route.ts`
- 変更： `hooks/useAnalyze.ts` (`buildQuizSourceText`, `toQuizRecords`, `fetchAndSaveQuizzes`)
- テスト： `tests/quiz-autosave.test.ts`（既存をessayに更新）＋新規予算テストを同ファイルに追記

**入出力：**
- 入力： Task 1 の `QuizEssaySchema, buildQuizEssayMessages, axesForKind`、Task 3 verdict（B前提）。
- 出力：
  - `POST /api/analyze/quiz` は `{text, model?}` を受け essay 3問のみ返す（旧choice/truefalse/short分岐を削除）。`NUM_PREDICT=2048` 維持、`inputBudgetChars` 維持、cache key に `quiz-v3-essay` を使用。
  - `toQuizRecords(articleId, quizEssay): {quizzes: QuizEntry[]; events: LearnEvent[]}` — `type:"essay"`, `kind/axes/rubricHints` 付き。

- [ ] **手順 1: Write the failing test**

```ts
it("essay 3問のみ保存し旧型を出さない", async () => {
  const { quizzes } = toQuizRecords("a1", { questions: [
    { kind: "discovery", question: "Q1", axes: ["essence","logic","evidence"], rubricHints: { essence:"h", logic:"h", evidence:"h" } },
    { kind: "analysis", question: "Q2", axes: ["essence","multi","evidence"], rubricHints: { essence:"h", multi:"h", evidence:"h" } },
    { kind: "proposal", question: "Q3", axes: ["essence","logic","evidence","solution"], rubricHints: { essence:"h", logic:"h", evidence:"h", solution:"h" } },
  ]});
  expect(quizzes).toHaveLength(3);
  expect(quizzes.every((q) => q.type === "essay")).toBe(true);
});
it("3000字超でも予算内に収まる", () => {
  expect(buildQuizSourceText({ summary: "a".repeat(2000), points: ["b".repeat(2000)], background: "c".repeat(2000), provenance: ["article"] }).length).toBeLessThanOrEqual(3000);
});
```

- [ ] **手順 2: Run test to verify it fails**

Run: `npm test -- tests/quiz-autosave.test.ts`
Expected: FAIL（旧5問・旧型を期待する既存assertionが落ちる）

- [ ] **手順 3: Implement route cutover＋`toQuizRecords` essay対応**

`runQuiz` を `QuizEssaySchema` 検証に置換、正規化で旧型を捨てるのではなく essay 以外を捨てる。失敗時は偽結果なし（`確認できない`）。

- [ ] **手順 4: Run test to verify it passes**

Run: `npm test -- tests/quiz-autosave.test.ts`＋`npm run typecheck`
Expected: PASS

- [ ] **手順 5: Commit**

```bash
git add app/api/analyze/quiz/route.ts hooks/useAnalyze.ts tests/quiz-autosave.test.ts
git commit -m "feat: switch quiz generation to essay 3-type"
```

### タスク 5: 採点の2-call化（server・hold・quota）

**ファイル：**
- 変更： `app/api/analyze/grade/route.ts`
- 変更： `lib/ai/routeChat.ts`（`kind:"grade"` のまま、2 calls分のusage記録を明示）
- テスト： 既存grade関連テストがあれば更新＋新規 `tests/grade-essay.test.ts` にserver mapping追記（`shouldHold`→hold、`isPassingEssay`→pass）

**入出力：**
- 入力： Task 2 の `GradeEssayDraftSchema/GradeEssaySchema, buildGradeEssayDraftMessages/Synth, shouldHold`、Task 4 の QuizEssay。
- 出力：
  - `POST /api/analyze/grade` は `{answer≤2000字, question, kind, axes, rubricHints, excerpt≤800字, model?}` を受け `{axisScores,total,max,pass,strengths,improvements,howToImprove,deeper,improvedExample,confidence,hold,holdReason,fromCache}` を返す。
  - `withSlot` は2 callsを一括、timeout call毎120s、修復再試行 call毎1回、usageはcall毎記録、cacheは最終gradeのみ（key=answer＋rubric＋model＋grade-v2-essay）。
  - 旧0-100経路は旧 `type!=="essay"` のみ残す。essayは厳密一致でもAI採点する。

- [ ] **手順 1: Write the failing test**

```ts
it("軸差≧2でholdし点数確定しない", () => {
  expect(shouldHold([4,4],[4,1])).toBe(true);
});
it("excerpt 800字超は圧縮される", () => {
  expect(compressExcerpt("x".repeat(2000)).length).toBeLessThanOrEqual(800);
});
```

- [ ] **手順 2: Run test to verify it fails**

Run: `npm test -- tests/grade-essay.test.ts`
Expected: FAIL（server未対応のためmapping未実装）

- [ ] **手順 3: Implement `chatOnce draft→synth` with `withSlot`, `extractWorkersText` 再利用、`GradeEssaySchema.parse(extractJson(text))`**

draftとsynthで同一grading model（既定GPT-OSS）を使用。client指定modelは検証上書き専用。軸差≧2またはconfidence=lowなら `hold:true`。

- [ ] **手順 4: Run test to verify it passes**

Run: `npm test -- tests/grade-essay.test.ts`＋`npm run typecheck`
Expected: PASS

- [ ] **手順 5: Commit**

```bash
git add app/api/analyze/grade/route.ts lib/ai/routeChat.ts tests/grade-essay.test.ts lib/essay.ts
git commit -m "feat: add 2-call essay grading with hold"
```

### タスク 6: DB移行（Dexie v3＋D1 0003＋sync）

**ファイル：**
- 変更： `lib/db.ts` (`DB_VERSION=3`, `QuizEntry` に `kind?/axes?/rubricHints?`、`AttemptEntry` に `hold?/total?/max?/confidence?`、`essayKnowledge` store追加)
- 新規： `db/migrations/0003_essay.sql`
- 変更： `app/api/sync/route.ts`（新列・新表のpull/push）
- テスト： `tests/repo.test.ts` にmigration・sync mappingテスト追記

**入出力：**
- 入力： Task 4/5 の新型。
- 出力：
  - `0003_essay.sql`: `ALTER TABLE quizzes ADD COLUMN kind TEXT; ADD COLUMN axes_json TEXT; ADD COLUMN rubric_json TEXT; ALTER TABLE attempts ADD COLUMN hold INTEGER DEFAULT 0; ADD COLUMN total INTEGER; ADD COLUMN max INTEGER; ADD COLUMN confidence TEXT; CREATE TABLE essay_knowledge (id TEXT PRIMARY KEY, article_id TEXT NOT NULL, ... , user_id TEXT);`
  - Dexie v3 stores に `essayKnowledge: "id, articleId"` 追加。旧レコードは欠損列なしで読める。

- [ ] **手順 1: Write the failing test**

```ts
it("旧quizレコードがv3で読める", async () => {
  const old = { id: "q1", articleId: "a1", type: "choice", question: "Q", answer: "A" };
  expect(() => QuizEntrySchemaV3.parse(old)).not.toThrow();
});
```

- [ ] **手順 2: Run test to verify it fails**

Run: `npm test -- tests/repo.test.ts`
Expected: FAIL（新列・新store未定義）

- [ ] **手順 3: Implement Dexie v3＋0003 SQL＋sync pull/push（quizzes新列・attempts新列・essay_knowledge）**

`exportJSON/importJSON/clearAllData` に essayKnowledge を含める。全文は含めない。

- [ ] **手順 4: Run test to verify it passes**

Run: `npm test -- tests/repo.test.ts`＋`npm run typecheck`
Expected: PASS

- [ ] **手順 5: Commit**

```bash
git add lib/db.ts db/migrations/0003_essay.sql app/api/sync/route.ts tests/repo.test.ts
git commit -m "feat: add essay DB migration v3 and sync"
```

### タスク 7: 知識自動蓄積（API＋保存＋表示素地）

**ファイル：**
- 新規： `app/api/analyze/knowledge/route.ts`
- 変更： `lib/prompts.ts` (`KNOWLEDGE_SYSTEM knowledge-v1`＋`buildKnowledgeMessages`)
- 変更： `lib/schemas.ts` (`KnowledgeSchema`：themes/problems/causes/fields/examples/solutions/transferable/factVsInference＋provenance必須)
- 変更： `lib/db.ts`（Task 6のstoreへの書込helperはここで使う）
- テスト： `tests/knowledge.test.ts` (新規)

**入出力：**
- 入力： Task 5 の採点完了、Task 6 の `essayKnowledge`。
- 出力：
  - `POST /api/analyze/knowledge` は `{excerpt≤800字, summary, points, answerPoints（回答要点≤400字）, model?}` を受け知識JSONを返す（`kind:"knowledge"` でusage記録、24h cache）。
  - 自動 trigger：reviewの採点完了後（合格／不合格／保留、通信失敗除く）にfire-and-forgetで1回。回答全文・記事全文の再送禁止。

- [ ] **手順 1: Write the failing test**

```ts
it("事実と推測を分離する", () => {
  const k = { themes: ["T"], problems: ["P"], causes: ["C"], fields: ["AI"], examples: [{ text: "E", provenance: "article" as const }], solutions: [{ text: "S", merits: "M", demerits: "D" }], transferable: ["X"], factVsInference: "fact/inferred分離文" };
  expect(KnowledgeSchema.safeParse(k).success).toBe(true);
});
```

- [ ] **手順 2: Run test to verify it fails**

Run: `npm test -- tests/knowledge.test.ts`
Expected: FAIL

- [ ] **手順 3: Implement knowledge route＋prompts＋schema（provenance必須、fact/inferred分離）**

- [ ] **手順 4: Run test to verify it passes**

Run: `npm test -- tests/knowledge.test.ts`＋`npm run typecheck`
Expected: PASS

- [ ] **手順 5: Commit**

```bash
git add app/api/analyze/knowledge/route.ts lib/prompts.ts lib/schemas.ts tests/knowledge.test.ts
git commit -m "feat: add essay knowledge accumulation"
```

### タスク 8: 復習UI essay化＋保留集計除外＋最終検証・最終報告

**ファイル：**
- 変更： `app/review/page.tsx`
- 変更： `lib/srs.ts`（保留時の `nextReview` 据置＋集計除外helper `isHoldAttempt` 追加ならここ）
- 変更： `app/library/*` 詳細（知識節表示：既存詳細に節追加）
- テスト： 既存 `tests/srs.test.ts` にhold据置テスト追記＋review表示の手動確認

**入出力：**
- 入力： Task 4/5/6/7 の全出力。
- 出力：
  - 復習カード：バッジ「問題発見／多角分析／解決策」、記事タイトル、問題文、複数行textarea、結果（総合＋観点別表＋良かった点／改善点／改善方法／深掘り／参考例＋信頼度／保留＋「AIによる練習用評価」注記）。旧バッジ・旧入力は旧 `type` のみ残す。
  - 集計：`hold:true` は正答率・苦手分野から除外、`dueAt` は翌日据置（level不変）。
  - 最終報告（9項目）：モデル名・版／採点能力検証／精度・一貫性問題／人間照合／採用方式と理由／実装機能／1採点のAPI数／推定Neurons／今後課題。未検証を断定しない。

- [ ] **手順 1: Write the failing test**

```ts
it("保留は正答率に含めない", () => {
  const attempts = [{ correct: true, hold: false }, { correct: false, hold: true }];
  expect(accuracyExcludingHold(attempts)).toBe(100);
});
it("保留はSRSを進めない", () => {
  expect(nextLevel(2, false)).toBe(1); // 既存
  // holdは呼び出し側でlevel不変＋翌日据置（helperで担保）
});
```

- [ ] **手順 2: Run test to verify it fails**

Run: `npm test -- tests/srs.test.ts`
Expected: FAIL（`accuracyExcludingHold` 未定義）

- [ ] **手順 3: Implement review UI essay化＋hold除外＋知識節表示＋textarea化**

スマホ1カラム・下部ナビ・ダークモード維持。採点中は disabled＋「採点中…（2段階目）」。

- [ ] **手順 4: Run verification**

Run: `npm test`＋`npm run typecheck`＋`npx opennextjs-cloudflare build`＋`npx wrangler deploy`
Expected: 全PASS、公開URLで1問完走（essay生成→回答→2-call採点→知識自動生成→usage記録）、スマホ表示崩れなし。

- [ ] **手順 5: Commit**

```bash
git add app/review/page.tsx lib/srs.ts app/library tests/srs.test.ts
git commit -m "feat: switch review UI to essay with hold handling"
```

## Self-Review

- Spec coverage：PART1→Task3、PART2→Task1/4、PART3→Task2/5/8、PART4→Task6/7、PART5→Task8、PART6→Task4/5/7のcalls・cache・quota、PART7→Task8の最終報告。旧温存・日本語・SRS・AGENTS手順はGlobal Constraints＋各Taskに分散。
- Step scan：各Stepは一動作＋判定可能。コード本体はbuilderに委ね、signature・値・assertionのみ固定。
- Type consistency：`EssayKind/Axis`→`axesForKind`→`QuizEssaySchema`→`toQuizRecords`→grade `axes`→`total/max/pass/hold`→DB `kind/axes/rubricHints/hold/total/max/confidence`→sync→UI表示で名称一致。
- Review Focus：5項目を各Taskのテストに割付済み。空欄なし。
- Proportion：specより短く、code blockはassertion・signature中心でtranscript化していない。
