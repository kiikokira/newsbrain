# NewsBrain Cloudflare移行 短期設計（承認済みとして進行）

日付: 2026-12-08
方式: **既存Next.js温存 ＋ OpenNextでWorkers化（案A）**

## 採用方式（1行）
既存Next.js App Routerを維持し `@opennextjs/cloudflare` でWorkers化、AIは抽象化してOllama（現行・開発用）とWorkers AI（本番）を使い分け、保存はD1を正としIndexedDBをキャッシュにする。

## なぜAか
- B（API分離・静的化）は作り直しが大きく既存の分析パイプライン（3段階＋階層・provenance・キャッシュ・クイズ自動保存）を壊す。
- C（検証だけ先行）は単発で終わり同期・課金ガード・PWAが残る。
- Aなら `app/api/*` と `lib/*` プロンプト資産をそのまま活かせる。

## 変更しないもの
- `lib/prompts.ts` / `lib/schemas.ts` / `lib/validate.ts` の契約
- `useAnalyze` の重複防止・キャッシュ・保存フロー
- `fetchArticle` のSSRF対策・抜粋化（全文を持たない）
- Dexie `newsbrain` の既存データ（移行ツールでD1へ）

## 追加するもの
1. `lib/ai/` — モデル台帳（allowlist）・プロバイダ抽象・使用量ガード
2. `wrangler.toml` ＋ `db/migrations/0001_init.sql`（D1 8テーブル＋使用量）
3. PWA manifest＋Service Worker＋下部固定ナビ（360〜430px対応）
4. `/api/ai/*` — モデル一覧・使用量・検証（実測usage保存、推定は明示）
5. D1リポジトリ（既存Dexieリポジトリと同型）＋エクスポート/インポート移行

## モデル方針
- 既定は `@cf/google/gemma-4-26b-a4b-it`（Freeで案内のあるもの）。
- 第一候補 `@cf/openai/gpt-oss-120b` はFree動作が実アカウントで確認できてから昇格。確認までは選択肢に出すが自動切替しない。
- 第三候補 `@cf/zai-org/glm-4.7-flash` をフォールバック候補に残す。
- 有料モデルへの自動切替・Paidへの自動UPGは禁止。allowlist外は実行拒否。

## 無料枠ガード
- 10,000 Neurons/日（JST 09:00リセット＝UTC 00:00）を厳守。
- 残20%警告・残10%強警告・枯渇時停止・翌日再開。
- 同時実行は既存mutexで直列化し、二重消費を防ぐ。長時間記事は中断再開可能にする。

## 順序
1. 土台（本ターン）：台帳＋ガード＋wrangler＋D1スキーマ＋テスト
2. プロバイダ接続：Workers AI実機検証（要ユーザー協力：`npx wrangler login`）
3. 分析・クイズ経路を抽象経由に切替
4. D1同期・認証・移行
5. 知識マップ最適化・コーチ/質問の節約化
6. PWA・モバイル仕上げ・全テスト
