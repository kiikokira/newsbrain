# Task 2 report — 設定＋Ollama接続状態

## Status: DONE (commit 69c6c47 `feat: ollama status and settings`)

## What built
- `lib/ollama.ts`: `classifyStatus(result:{ok,models}, busy)`（busy→`busy`、`!ok`→`down`、空→`no-model`、他→`connected`。署名は指定通り exact）、`checkOllama(baseUrl?)`・`listModels(baseUrl?)`（サーバーのみ `/api/tags`、タイムアウト8秒、`resolveBaseUrl` で env 既定＋呼出毎上書き、`assertLocalOllamaUrl` で Ollama 宛 localhost のみ許可＝SSRF防止）。既定値リテラルは `getEnv()` 経由のみ、直書きなし。
- `app/api/ollama/status/route.ts`: `GET /api/ollama/status[?baseUrl=] -> {state, models, baseUrl}`。例外時は `{state:"error", message:"確認できない"}` 500。
- `app/api/ollama/models/route.ts`: `GET /api/ollama/models -> {models, baseUrl}`。
- `app/api/ollama/chat/route.ts`: `POST /api/ollama/chat` 汎用プロキシ（`{model, messages, stream:false, options?}` を Ollama `/api/chat` へ転送、タイムアウト120秒）。model 未指定は env 既定。不通時は 502＋「Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。」、架空結果は返さない。以降タスクはこの経路のみを使う。
- `hooks/useOllamaStatus.ts`: マウント時1回＋手動 `refresh()` のみ（pollingなし）。取得中は `busy`/`"busy"`＝処理中表示、失敗時は `"error"`。
- `components/OllamaBadge.tsx`: 状態バッジ＋指定文言2件（down／no-model 時）を表示。`getOllamaMessage()` を設定画面と共有。
- `app/settings/page.tsx`（client化）: 接続テスト・モデル選択（取得一覧の select＋自由入力＋一覧更新）・context長・**保存ボタン**（parked 指摘の対応）。保存先は IndexedDB（`newsbrain/settings/ollama`）＋localStorage ミラー。モデル空時は ``ollama pull {env既定モデル}`` の導入案内。`OllamaBadge` をヘッダー状態＋テスト結果の両方に表示。ブラウザから Ollama 直呼びなし（すべて `/api/*` 経由）。

## Tests (TDD)
- RED: `tests/ollama.test.ts`（down／no-model／connected の3件）を先に作成 → `npx vitest run tests/ollama.test.ts` は `Error: Cannot find module '../lib/ollama'` で FAIL（suite fail、0 test）。
- GREEN: 実装後 → `tests/ollama.test.ts` 3/3 PASS。フルスイート `npx vitest run` 2 files・6/6 PASS（Task 1 の shell/env 3件も維持）。`npx tsc --noEmit` PASS（exit 0。途中で route の import 深さ `../../../` → `../../../../` を1件修正）。
- 接続テスト等の動作確認は実 Ollama が無い環境のため未実施（単体＋型で担保）。

## Files changed (commit 69c6c47, 8 files, +642/-8)
- 新規: `lib/ollama.ts`、`app/api/ollama/status/route.ts`、`app/api/ollama/models/route.ts`、`app/api/ollama/chat/route.ts`、`hooks/useOllamaStatus.ts`、`components/OllamaBadge.tsx`、`tests/ollama.test.ts`
- 変更: `app/settings/page.tsx`

## Self-review
- brief の Files／Interfaces／Global Constraints／Steps／controller notes をすべて満たすことを確認（保存アクション有り、指定文言2件＋「確認できない」有り、pull 案内有り、日本語UI、pollingなし）。
- リテラル `qwen3.5:4b`／`127.0.0.1` は `lib/env.ts` 既定値とテストの assertion／データのみ。アプリコードは `getEnv()` 経由（grep 確認）。
- スコープ外の変更なし（layout 等は不変）。

## Concerns
- chat プロキシのタイムアウトを120秒にしている（生成には8秒では足りないため）。brief の「タイムアウト8秒」は tags 系に適用。後続タスクで要調整なら変更可。
- 実 Ollama への疎通確認は未実施。Ollama 起動環境で `/api/ollama/status` と設定画面の接続テストを手動確認してほしい。

---

## Fix round 1/5 (commit e58a8bd `fix: full 6-state classifyStatus and client/server split for ollama`)

### What changed
- Finding (1): `classifyStatus` が6状態すべてを返すよう拡張。`result` は `| null | undefined` を許容（未取得→`"checking"`）、第3引数 `failed=false` を追加（通信不成立→`"error"`）。既存の2引数呼び出しはそのまま型検査を通るため `tests/ollama.test.ts` は無改変で3件PASS。`isOllamaStatusState()` ガードも追加。hook・設定画面・status ルートの `"busy"`／`"error"`／初期値／whitelist 分岐といったアドホック文字列をすべて `classifyStatus(...)` 呼び出しに置換（設定画面の冗長な「確認できない」フォールバック表示も削除＝バッジが描画）。`getOllamaMessage` は `OllamaBadge` から `lib/ollama.ts` に移動し共有。
- Finding (2): モジュール分割。`lib/ollama.ts`＝クライアント安全（型・classifyStatus・文言のみ、fetch/envなし）。直接fetch系（`checkOllama`・`listModels`・`resolveBaseUrl`・`assertLocalOllamaUrl`）は新設 `lib/ollama-server.ts`（サーバー専用）に移動。クライアント3ファイル（hook／badge／settings）は `lib/ollama` のみimport、3ルートは server モジュールからimport。`server-only` パッケージは未導入環境のため不使用（本番依存追加なし）。代わりに `tests/ollama-boundary.test.ts` をガード化：6状態フル契約7件＋境界3ファイル×2件（server import禁止・`/api/tags`・`/api/chat` 直呼び禁止）＋client-safe無害性1件。

### Covering tests
- Command: `npx tsc --noEmit && npx vitest run`
- Output: tsc PASS（exit 0、エラーなし）。vitest 3 files・20/20 PASS（内訳：shell/env 3件＋`ollama.test.ts` 3件無改変＋`ollama-boundary.test.ts` 14件新規）。
- grepでクライアント3ファイル＋hook内に状態リテラルのアドホック使用が残っていないことを確認（残存はコメント1件のみ）。
