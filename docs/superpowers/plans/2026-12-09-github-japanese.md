# GitHub表示 日本語化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** リポジトリ側で変えられるGitHub表示（ワークフロー名・README・PR/Issueテンプレ）を日本語化する

**Architecture:** アプリ本体は触らず、`.github/` と `README.md` の文書のみ変更する。ワークフロー名は `CI` 接頭辞を残してチェック名の追跡性を維持し、README・テンプレは新規作成する。

**Tech Stack:** GitHub Actions (ubuntu-latest, Node 24), Markdown, YAML

**Spec:** `docs/superpowers/specs/2026-12-09-github-japanese-design.md`

## Global Constraints

- 文書のみ変更なのでデプロイ不要、ただしGitHubへのpushは行う
- `npm test` と `npm run typecheck` は実行する
- ワークフロー表示名は `CI（テスト・型チェック・ビルド）` をverbatimで使う（全角括弧）
- ジョブ表示名は `テスト・型チェック・ビルド` をverbatimで使う
- 過去のActions実行履歴タイトルは書き換わらない（今後の実行から日本語になる）
- アプリ本体機能は変更しない

## Review Focus

- ワークフロー名変更で必須ステータスチェック名が不一致になる → Task 1で `git diff .github/workflows/ci.yml` とCI実行で確認する
- YAML構文エラーでCI自体が起動しない → Task 1でYAMLパース検証を入れる
- READMEのリンク切れ（公開URL・相対パス）がスマホ表示で迷子になる → Task 2でリンク目視＋`npm run build`不要だが記載URLを固定値で検証する
- テンプレ配置パス誤りでGitHubが認識しない → Task 3で配置パスを固定値で検証する
- 日本語の文字化け（全角括弧・中点）がActions一覧で崩れる → Task 1とTask 3でUTF-8・exact文字列を検証する

---

### Task 1: ワークフロー表示名の日本語化

**Files:**
- Modify: `.github/workflows/ci.yml`
- Test: 目視＋YAML検証（既存 `npm test` を流用）

**Interfaces:**
- Consumes: なし（独立）
- Produces: ワークフロー名 `CI（テスト・型チェック・ビルド）`、ジョブ名 `テスト・型チェック・ビルド`（後続PRのチェック名になる）

- [ ] **Step 1: 現状確認（失敗条件の固定）**

Run: `git diff -- .github/workflows/ci.yml` が空、`grep "^name:" .github/workflows/ci.yml` が `name: CI` のみであることを確認する
Expected: `name: CI` の1行のみ、ジョブに `name:` なし

- [ ] **Step 2: `name:` を日本語化する**

`.github/workflows/ci.yml` の1行目 `name: CI` を `name: CI（テスト・型チェック・ビルド）` に変更し、job `test:` 直下に `name: テスト・型チェック・ビルド` を追加する（インデント2スペース、他は変更しない）

- [ ] **Step 3: YAML検証＋既存テスト実行**

Run: `npm test` と `npm run typecheck`
Expected: 両方PASS（YAML構文エラーがあればここでCI定義自体は読めるが、push後のActions起動確認はTask完了後に目視する）

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "chore(ci): ワークフロー表示名を日本語化"
```

### Task 2: 日本語README新設

**Files:**
- Create: `README.md`
- Test: 目視（トップページ相当）

**Interfaces:**
- Consumes: Task 1のワークフロー名（READMEの「開発・運用」節でチェック名に触れる場合のみ参照）
- Produces: `README.md`（`# NewsBrain` 始まり、日本語見出し固定）

- [ ] **Step 1: 不在確認**

Run: `ls README.md` が存在しないことを確認する
Expected: `No such file`（新規作成が正当化される）

- [ ] **Step 2: `README.md` を作成する**

見出しをverbatimで固定: `# NewsBrain`、`## 概要`、`## 使い方`、`## 主な画面`、`## 開発・運用`。本文は以下を必ず含める: 「ニュースを読み、理解を育てる学習アプリ」、公開URL `https://newsbrain.kiiko2641.workers.dev`、`npm run dev`、`npm test` → `npm run typecheck` → `npx opennextjs-cloudflare build` → `npx wrangler deploy` の順序。7画面名（分析・ライブラリ・マップ・復習・コーチ・質問・設定）を列挙する。詳細な文章は実装者に委ねるが、上記verbatimは必須とする

- [ ] **Step 3: 検証**

Run: `npm test` と `npm run typecheck`
Expected: 両方PASS（README追加でアプリに影響しないことを確認）。加えて作成した `README.md` の先頭10行を目視し、見出し順序がStep 2通りであることを確認する

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: 日本語READMEを追加"
```

### Task 3: PR・Issueテンプレ日本語化

**Files:**
- Create: `.github/pull_request_template.md`
- Create: `.github/ISSUE_TEMPLATE/bug_report.md`
- Create: `.github/ISSUE_TEMPLATE/feature_request.md`
- Create: `.github/ISSUE_TEMPLATE/config.yml`

**Interfaces:**
- Consumes: Task 2のREADME（重複説明を避けるため概要1行のみ参照）
- Produces: 日本語テンプレ一式（今後のPR/Issue作成画面が日本語になる）

- [ ] **Step 1: 不在確認**

Run: `ls .github/pull_request_template.md .github/ISSUE_TEMPLATE` が存在しないことを確認する
Expected: 存在しない（新規作成が正当化される）

- [ ] **Step 2: 4ファイルを作成する**

`.github/pull_request_template.md` に見出しverbatim: `## 概要`、`## 変更内容`、`## 動作確認`、`## 関連Issue`。`bug_report.md` に `name: バグ報告`、`feature_request.md` に `name: 機能要望` を含める。`config.yml` に `blank_issues_enabled: false` と `contact_links` なしの最小構成を書く。本文の詳細は実装者に委ねるが、上記verbatimは必須とする

- [ ] **Step 3: 検証**

Run: `npm test` と `npm run typecheck`
Expected: 両方PASS。加えて4ファイルがUTF-8で読め、`grep -r "概要" .github/pull_request_template.md` がヒットすることを確認する

- [ ] **Step 4: Commit**

```bash
git add .github/pull_request_template.md .github/ISSUE_TEMPLATE
git commit -m "docs(github): PR・Issueテンプレを日本語化"
```
