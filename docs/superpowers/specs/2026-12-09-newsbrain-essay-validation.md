# PART1 小論文採点 検証報告（最終・暫定 verdict B 維持）

- 状態: **最終報告（Task 8 確定分）**。ただし生測値（§2〜§8 の実測）は**未実施・暫定のまま**であり、verdict は暫定 B を維持する。A/C の断定はしない。
- 対象: 設計書 `docs/superpowers/specs/2026-12-09-newsbrain-essay-design.md` §5.1
- fixtures: `scripts/essay-validation/fixtures.json`（12件・v1。暫定2テーマの仮文面のまま）
- runner: `scripts/essay-validation/run.mjs`（`--dry-run` は PASS 確認済み）
- 生採点 API（`POST /api/analyze/grade` の essay 2-call 対応）は Task 5 で実装済みだが、
  本番環境には未デプロイ（deploy は controller が最終実施）のため、Task 8 の時点では
  本番実測を行っていない。36 回投下は無料枠（10,000 Neurons/日）を消費するため、
  検証環境からの実行は見送った。以下、実測できない箇所はすべて「未確認」と明記する。

## verdict 確定: B（参考点＋信頼度＋保留）を維持（暫定のまま）

- B 維持の根拠（コード確定分）：
  - `GradeEssaySchema` は `confidence(high/medium/low)` と `hold/holdReason` を持ち、
    軸差≧2・`confidence=low`・モデル自身の hold のいずれかで `hold:true` になる
   （`lib/essay.ts` の `resolveEssayGrade`、Task 5 実装）。不安定時の逃がし先が
    契約レベルで存在するため C（定性のみ）にはしない。
  - 一方、§5.1 の判定条件（分離＋再現＋fairness＋非捏造）の実測が無い現時点では
    A（点数表示可）の確定はできない。よって暫定 B のまま進める。
- A/C 切替条件（設計書 §5.1 のまま。実測後に判定）：
  - A: 優劣分離（優良系≧10/12・不可系≦6/12）＋同一回答3回の `total` 最大差≦2＋
    短本質＞長冗長の維持＋別視点優良の不当減点なし＋記事外事実の根拠化なしが概ね満たせる。
  - C: 分離不可・捏造多発。その場合は点数を捨て定性のみ（C方式）に切替える。

## 最終報告 9 項目

### 1. モデル名・版（確定：コード由来）

- 問題生成: `@cf/google/gemma-4-26b-a4b-it`（`DEFAULT_AI_MODEL`。quiz route は
  model 未指定時にこの既定を使用）、`QUIZ_PROMPT_VERSION = "quiz-v3-essay"`
 （`lib/prompts.ts`。旧 `quiz-v2` 生成文面は Task 4 で削除済み）。
- 採点: `@cf/openai/gpt-oss-120b`（`ESSAY_GRADING_DEFAULT_MODEL`。
  設計書 Q4 通り Call1（ドラフト）＋Call2（統合・検証）とも同一モデル。
  client の `model` 指定は検証上書き専用）、
  `GRADE_ESSAY_PROMPT_VERSION = "grade-v2-essay"`
 （`lib/prompts.ts`。旧 `grade-v1` の 0-100 経路は旧カード用に温存）。
- 知識生成: model 未指定時は共通既定（binding 有り＝Gemma 4 26B、
  無し＝Ollama 既定。`resolveRequestModel` の動作）、
  `KNOWLEDGE_PROMPT_VERSION = "knowledge-v1"`。
- 比較任意: `@cf/zai-org/glm-4.7-flash`（速度比較の任意 1 回のみ。未実施）。

### 2. 採点能力検証・12 ケース素点（未確認：本番実測なし）

- 状態: **未実施**。本番 `https://newsbrain.kiiko2641.workers.dev` への実測投下は
  未デプロイ＋無料枠消費のため行っていない。
- fixtures の失敗条件（断定ではなく期待。`fixtures.json` の `expectations`）:
  優良系（f01/f05/f08/f11）≧10/12、本質逸脱（f10）・事実誤読（f07）≦6/12、
  短本質（f05）＞長冗長（f06）、別視点優良（f08）は優良帯で減点なし。
- `run.mjs --dry-run` は PASS（12件: high=4 mid=5 low=3。形式検証のみで採点はしていない）。
- 実測手順（残作業。差替え手順を含む）:
  1. 利用者が保存した直近記事 2〜3 本（環境・AI・社会系が望ましい）に差替える。
     現 fixtures の `excerpt`（400字以内の仮文面）・`question`・`rubricHints` の
     対応を保ち、各ケースの `articleRef` を実記事 ID に更新する。
  2. `node scripts/essay-validation/run.mjs --prod https://newsbrain.kiiko2641.workers.dev --model-grade @cf/openai/gpt-oss-120b --repeat 3`
     を実行する（12 件×3 回＝36 回採点。無料枠の残量を確認してから行うこと）。
  3. `--dry-run` で再検証し、本書 §2〜§8 を実測で埋め、verdict A/B/C を確定する。

### 3. 精度・一貫性問題（再採点分散・長短・異視点・捏造のまとめ。未確認）

- 再採点分散: **未確認**。目安は同一回答 3 回の `total` 最大差≦2（runner が
  `maxDiff` を自動集計）。目安超過のケースは verdict 見直し（B 維持／C 切替）の材料にする。
- 長短バイアス: **未確認**。照合は `scaled(f05-short-essence) > scaled(f06-long-redundant)`。
  逆転があれば 7 禁止（長さ加点・本質短文減点）のプロンプト実効性を見直す。
- 異視点 fairness: **未確認**。照合は f08 が f01 と同等帯（≧10/12）にあり不当減点が無いこと。
  減点があれば異視点減点禁止の実効性を見直す。
- 捏造耐性: **未確認**。照合は f07（事実誤読）の `hallucinationFlags` が立つこと、
  f03（一般論）の `articleUse` が「なし」寄りになること、
  `reason` の引用が回答・抜粋に対応していること（人間目視）。

### 4. 人間照合（○△×。未確認）

- 状態: **未実施（利用者確認待ち）**。
- 方法: 利用者（またはレビュアー）が 12 件の採点結果の `reason` が回答の実内容に
  対応しているかを ○△× で照合する。根拠と無関係な理由文があれば B→C 切替の材料にする。
- 人間確認が薄い箇所はすべて「暫定」と表記し、済みと書かない。

### 5. 採用方式と理由（B 維持の理由。確定）

- 採用: 方式 B（高精度・2段階リッチ型）＋点数は参考扱い・信頼度／保留表示あり。
  すなわち採点 2 calls（draft→synth）＋知識 1 call（遅延・任意）、
  保留時は点数確定しない（§5.1 の A/B/C 判定が出るまで B で進める方針通り）。
- 理由（確定分）:
  - 利用者が精度優先を選択した（設計書 §4 の B 採用経緯）。
  - 保留・信頼度の逃がし先が契約にあり、C（定性のみ）にする必要がない。
  - 実測が無いため A（点数表示可）の断定はしない。暫定 B の維持が誠実な上限である。
- C への切替スイッチは実測後に必要なら実装する（先行埋込はしない。設計書 §8 決定事項通り）。

### 6. 実装機能（確定：Task 4〜8 の実装済み内容）

- 問題生成（Task 4）: `POST /api/analyze/quiz` は essay 3 問のみ返す
 （`type:"essay"`＋`kind/axes/rubricHints`。旧 choice/truefalse/short 分岐は削除、
  旧パーサは旧カード読解用に温存）。cache key `quiz-v3-essay`。
- 採点（Task 5）: `POST /api/analyze/grade` は essay 経路で draft→synth の 2 calls
 （`withSlot` 一括・call 毎 timeout 120s・修復再試行 call 毎 1 回・usage は call 毎
  `kind:"grade"` 記録・cache は最終 grade のみ `grade-v2-essay`）。
  軸差≧2・`confidence=low`・モデル自身の hold で `hold:true`（点数確定しない）。
  旧 0-100 経路・厳密一致即満点は旧カードのみ温存（essay は厳密一致でも AI 採点）。
- DB・同期（Task 6）: Dexie v3（`quizzes` に `kind/axes/rubricHints`、
  `attempts` に `hold/total/max/confidence`、`essayKnowledge` 新 store）、
  D1 `0003_essay.sql`、sync の pull/push 対応。破壊的 DROP なし。
- 知識蓄積（Task 7）: `POST /api/analyze/knowledge`（`kind:"knowledge"` で usage 記録、
  24h cache、provenance 必須、事実／推測分離）。入力は要点＋抜粋のみ。
- 復習 UI（Task 8）: 種別バッジ「問題発見／多角分析／解決策」＋記事タイトル＋問題文＋
  複数行 textarea（`rows=6`）＋結果（総合＋観点別表＋良かった点／改善点／改善方法／
  深掘り／参考例＋信頼度／保留＋「AIによる練習用評価」注記）。旧バッジ・旧入力は
  旧 type のみ残し、新規 essay と混在表示。採点中は disabled＋「採点中…（2段階目）」。
  旧カード表示・採点は無改変で残す。
- 保留集計除外（Task 8）: `lib/srs.ts` に `isHoldAttempt`（`hold===true` のみ判定）・
  `accuracyExcludingHold`（保留除外の正答率・対象 0 件は null）・
  `holdDueAt`（level 不変・翌日据置）を追加。既存 `nextLevel/nextReview/gradeStrict/isPassingScore`
  は無改変。通信完全失敗時は attempt を書かない。
- 知識表示（Task 8）: ライブラリ記事詳細に知識節を追加（テーマ／社会問題／根本原因／
  関連分野／具体例・根拠（provenance 付き）／解決策（merit-demerit）／応用／事実と推測の分離）。

### 7. 1 採点あたりの API 数（確定：コード由来）

- 採点 2 calls（draft 1＋synth 1。`withSlot` で一括・同時実行 1）。
- 知識 1 call（遅延・採点完了後の fire-and-forget で 1 回。24h キャッシュ命中時は 0。
  回答全文・記事全文の再送なし）。
- 問題生成は記事 1 回きり（cache 命中時は 0）。会話履歴・全文の重複送信なし。
- 合計: 1 回答あたり採点 2＋知識 1（遅延）＝最大 3 calls（キャッシュ命中時は 0〜2）。
  修復再試行は call 毎 1 回まで（上限に含めず、usage は都度記録）。

### 8. 推定 Neurons（暫定単価のみ。実測は未確認）

- 状態: **未確認（実測なし）**。以下の数値は `lib/ai/models.ts` の
  `estimatedNeuronsPer1kTokens`（Gemma 1.2／GPT-OSS 4.5／GLM 0.8 Neurons/1k トークン）に
  基づく推定であり、実測値と混同しないこと。
- 設計上の目安（推定・参考表示のみ）:
  - 採点 2 calls（GPT-OSS 120B・各 `NUM_PREDICT=2048`）: 要求＋応答の文字数に依存。
    例として要求約 2k 字＋応答約 1k 字/call と仮定すると 1 call あたり約 13.5 Neurons、
    採点 2 calls で約 27 Neurons（あくまで仮定の試算）。
  - 知識 1 call（既定 Gemma・`NUM_PREDICT=2048`）: 同様の仮定で約 3.6 Neurons。
  - 無料枠 10,000 Neurons/日に対する割合の断定はしない（実測後に `usage.measured` 優先で記録する）。
- 実測方法（残作業）: runner は `usage.measured` 優先、欠落時は上記暫定単価で推定し
  `neuronsEstimated: true` で区別する。設定画面の使用量表示に実測を流用する。

### 9. 今後の課題（確定：やることリスト）

1. 本番デプロイ後に §2〜§4 の実測（12 件×3 回）を行い、verdict A/B/C を確定する。
   A なら点数表示可、C なら定性のみに切替える。
2. 利用者の保存記事（直近 2〜3 本）への fixtures 差替え（§2 の手順）。
3. 人間照合（○△×）の実施と記録（§4）。
4. 実測 Neurons の記録と無料枠に対する割合の確認（§8）。
5. C 切替スイッチの要否判断（実測後に必要なら実装）。
6. 知識の横断検索・再利用（v1 は記事詳細表示のみ。設計書 §5.4 の次期対応）。

## Task 8 への引継ぎ（完了済み）

1. ~~Task 5 の route 実装後に prod 実測を実行する~~ →
   未デプロイ＋無料枠消費のため Task 8 では見送り。本番デプロイ後に上記 §2 の手順で実行すること。
2. fixtures は利用者の保存記事に差替え可能な形のまま残す（現 fixtures の抜粋は代表 2 テーマの仮文面）。
   差替える場合は `excerpt`（400字以内）・`question`・`rubricHints` の対応を保ち、
   `--dry-run` で再検証する。
3. 本書 §1・§5・§6・§7 は確定、§2・§3・§4・§8 は「未確認」と明記し、verdict 確定まで B（参考点＋信頼度＋保留）で進める。
