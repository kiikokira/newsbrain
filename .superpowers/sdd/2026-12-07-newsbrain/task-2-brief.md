# Task 2 brief — 設定＋Ollama接続状態

**Files:**
- Create: `app/api/ollama/status/route.ts`, `app/api/ollama/models/route.ts`, `app/api/ollama/chat/route.ts`, `hooks/useOllamaStatus.ts`, `components/OllamaBadge.tsx`, `lib/ollama.ts`
- Test: `tests/ollama.test.ts`
- Modify: `app/settings/page.tsx` (Task1外殻に接続テスト・モデル選択・context長・保存を実装)

**Interfaces:**
- Consumes: `getEnv()` from Task 1 (lib/env.ts)
- Produces: `GET /api/ollama/status -> {state, models}`, `checkOllama(baseUrl)`, `listModels(baseUrl)`, `classifyStatus(result:{ok:boolean,models:string[]}, busy:boolean) -> "connected"|"checking"|"down"|"no-model"|"busy"|"error"`, `useOllamaStatus()` in hooks

Global Constraints (verbatim):
- `OLLAMA_BASE_URL=http://127.0.0.1:11434` 既定、env＋設定画面で変更可、`OLLAMA_MODEL=qwen3.5:4b` 既定、直書き禁止
- ブラウザから直接Ollamaを呼ばない、必ずNext.jsサーバー経由
- Ollama停止時は「Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。」、モデル無し時は「AIモデルが見つかりません。Ollamaにモデルをインストールしてください。」、不明は「確認できない」、AI不通時に架空結果を表示しない

Steps:
- [ ] Step 1: Write failing test tests/ollama.test.ts exactly as plan (down/no-model/connectedの3件)
- [ ] Step 2: Run `npx vitest run tests/ollama.test.ts` expecting FAIL
- [ ] Step 3: Implement `classifyStatus(), checkOllama(), listModels()` in lib/ollama.ts＋3 route handlers。サーバーのみfetchで`{baseUrl}/api/tags`と`/api/chat`最小ping、タイムアウト8秒、baseUrlはenv既定＋呼出毎上書き許可、Ollama宛のみlocalhost許可。chatは汎用プロキシ（model/messages/stream:false、Ollama公式準拠）
- [ ] Step 4: Run `npx vitest run tests/ollama.test.ts && npx tsc --noEmit` expecting PASS。設定画面で接続テスト・モデル選択・context長変更が保存される（IndexedDB設定＋表示バッジ）
- [ ] Step 5: Commit `feat: ollama status and settings`

Notes from controller:
- 前タスクレビューの parked: settingsのformに保存按钮がなかった。今回は必ず保存アクションを実装し、指定文言2件をUIに表示すること。
- `useOllamaStatus` は pollingしすぎないこと（手動テスト＋マウント時1回＋busy時は処理中表示）。
- 日本語UI。モデル一覧が空なら導入案内（`ollama pull qwen3.5:4b`相当の案内文）を出すこと。
