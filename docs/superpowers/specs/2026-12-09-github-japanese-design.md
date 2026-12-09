# GitHub表示 日本語化 短期設計

承認日: 2026-12-09 / 選択: B標準

## 意図・なぜ
スマホで見るGitHub（トップ・Actions・PR作成）を日本語にする。アプリ本体は既に日本語（「ニュースを読み、理解を育てる学習アプリ」、`html lang="ja"`）のため、リポジトリ表示だけ取り残されている。

## 目標
- `.github/workflows/ci.yml` のワークフロー表示名を日本語化（今後のRunsが日本語で並ぶ）
- 日本語 `README.md` 新設（トップページが日本語になる）
- PR・Issueテンプレを日本語化（新規作成画面が日本語になる）

## 非目標
- GitHub本体文言（All workflows / Search runs等）の翻訳
- 過去Runs履歴タイトルの書き換え
- ブランチ名・リポジトリ名変更、アプリ機能変更

## アンチゴール
- CIを壊すこと、チェック名不一致で保護が赤になること

## 制約
- 過去履歴は変わらない、今後の実行から日本語になる
- `name` 変更はチェック名が変わる（`CI` 接頭辞を残して検索性を維持）
- 文書のみ変更なのでデプロイ不要・pushは必要（NewsBrain運用ルール）
- `npm test` と `npm run typecheck` は実行する

## アプローチ
- A最小（表示名のみ）: 速いがトップは英語のまま → 不採用
- B標準（採用）: A＋日本語README＋PR・Issueテンプレ日本語化
- Cフル: B＋説明文手動変更＋既存docs見直し → 範囲が広いので不採用

## 決定内容
- `ci.yml`: `name: CI` → `name: CI（テスト・型チェック・ビルド）`、job `test` に `name: テスト・型チェック・ビルド` 追加
- `README.md`: 概要、使い方（公開URL＋`npm run dev`）、主な画面7つ、開発・運用手順（test→typecheck→build→deploy）
- `.github/pull_request_template.md`、`.github/ISSUE_TEMPLATE/{bug_report.md,feature_request.md,config.yml}` を日本語で新設

## ビルダーに残す点
- 文章のexactな言い回し、動作確認結果
