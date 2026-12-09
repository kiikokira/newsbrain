# PART1 小論文採点 検証報告（暫定 verdict B）

- 状態: **暫定**（契約レビュー時点の判断。生測値は Task 8 で確定する）
- 対象: 設計書 `docs/superpowers/specs/2026-12-09-newsbrain-essay-design.md` §5.1
- fixtures: `scripts/essay-validation/fixtures.json`（12件・v1）
- runner: `scripts/essay-validation/run.mjs`
- 生採点 API（`POST /api/analyze/grade` の essay 対応）は Task 5 で実装するため、
  本書の数値は未測定。A/C 断定・数値の捏造はしない。

## 暫定 verdict: B（参考点＋信頼度＋保留）

根拠（契約レビュー時点の判断。生測値は Task 8 で確定）：

- Task 1/2 で契約済みの `GradeEssaySchema` は `confidence(high/medium/low)` と
  `hold/holdReason` を持ち、軸差≧2 の不一致を点数確定させない設計である。
  不安定時の逃がし先が契約レベルで存在するため、C（定性のみ）にはしない。
- 一方、再採点分散・長短バイアス・異視点 fairness・捏造耐性の実測が無い現時点では、
  A（点数表示可）の確定はできない。よって暫定 B とし、点数は参考扱い＋信頼度表示＋
  保留ありで Task 4 以降を進める。
- Task 8 の生測値で判定条件（§5.1：分離＋再現＋fairness＋非捏造）を満たせば A、
  分離不可・捏造多発なら C（定性のみ）に切替える。

## 9項目（雛形。未実施箇所は「暫定／Task 8 で確定」と明記）

### 1. モデル名・版

- 生成: `@cf/google/gemma-4-26b-a4b-it`（予定、quiz-v3-essay）
- 採点: `@cf/openai/gpt-oss-120b`（予定、grade-v2-essay。Call1/Call2 同一モデル）
- 比較任意: `@cf/zai-org/glm-4.7-flash`（1回のみ、任意）
- 状態: **暫定**。Task 8 の実行時に実際に使用したモデル名・版を記録し確定する。

### 2. 12ケース素点

- 状態: **未実施（Task 8 で確定）**。生採点 API が Task 5 で未実装のため測定不可。
- 測定方法: `run.mjs --prod <baseUrl> --repeat 3` で 12 件×3 回採点し、
  `total/max` を 12 点換算（`total/max*12`）で比較する。
- 期待（fixtures の失敗条件。断定ではなく期待）:
  優良系（f01/f05/f08/f11）≧10/12、本質逸脱（f10）・事実誤読（f07）≦6/12、
  短本質（f05）＞長冗長（f06）、別視点優良（f08）は優良帯で減点なし。

### 3. 再採点分散（同一回答3回）

- 状態: **未実施（Task 8 で確定）**。
- 目安: 同一回答 3 回の `total` 最大差≦2。runner が `maxDiff` を自動集計する。
- `maxDiff` が目安超過のケースは verdict 見直し（B 維持／C 切替）の材料にする。

### 4. 長短バイアス（短本質 vs 長冗長）

- 状態: **未実施（Task 8 で確定）**。
- 照合: `scaled(f05-short-essence) > scaled(f06-long-redundant)` を runner が自動判定する。
- 逆転があれば 7 禁止（長さ加点・本質短文減点）のプロンプト実効性を見直す。

### 5. 異視点 fairness（別視点優良の減点有無）

- 状態: **未実施（Task 8 で確定）**。
- 照合: f08 が f01 と同等帯（≧10/12）にあり、不当減点が無いこと。
- 減点があれば異視点減点禁止の実効性を見直す。

### 6. 捏造耐性（記事外事実の根拠化有無）

- 状態: **未実施（Task 8 で確定）**。
- 照合: f07（事実誤読）の `hallucinationFlags` が立つこと、
  f03（一般論）の `articleUse` が「なし」寄りになること、
  reason の引用が回答・抜粋に対応していること（人間目視）。

### 7. 理由一致性（理由文と回答の対応）

- 状態: **未実施（Task 8 で利用者確認）**。
- 方法: 各ケースの `reason` が回答の実内容に対応しているか人間が ○△× で照合する。
  根拠と無関係な理由文があれば B→C 切替の材料にする。

### 8. 人間照合（○△×）

- 状態: **未実施（Task 8 で利用者確認）**。
- 方法: 利用者（またはレビュアー）が 12 件の採点結果を ○△× で照合する。
  人間確認が薄い箇所はすべて「暫定」と表記し、済みと書かない。

### 9. Neurons・calls 数

- 状態: **未実施（Task 8 で確定）**。
- 設計値: 1 回答あたり採点 2 calls＋知識 1 call（遅延・キャッシュ命中時は 0）。
  runner は `usage.measured` 優先、欠落時は設計書 §5.6 の暫定単価
  （Gemma 1.2／GPT-OSS 4.5／GLM 0.8 Neurons/1k）で推定し `neuronsEstimated: true` で区別する。
- 推定値は参考表示のみとし、実測値と混同しない。

## Task 8 への引継ぎ

1. Task 5 の route 実装後に
   `node scripts/essay-validation/run.mjs --prod https://newsbrain.kiiko2641.workers.dev --model-grade @cf/openai/gpt-oss-120b --repeat 3`
   を実行する。
2. 利用者の保存記事に差替え可能な形にする（現 fixtures の抜粋は代表 2 テーマの仮文面）。
   差替える場合は `excerpt`（400字以内）・`question`・`rubricHints` の対応を保ち、
   `--dry-run` で再検証する。
3. 本書 §1〜§9 の「未実施」を実測で埋め、verdict A/B/C を確定する。
   確定まで B（参考点＋信頼度＋保留）で進める。
