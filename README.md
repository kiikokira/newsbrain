# NewsBrain

## 概要

ニュースを読み、理解を育てる学習アプリです。

## 使い方

公開中のアプリはこちらです。

- 公開URL: https://newsbrain.kiiko2641.workers.dev

ローカルで動かす場合:

```bash
npm install
npm run dev
```

## 主な画面

- 分析
- ライブラリ
- マップ
- 復習
- コーチ
- 質問
- 設定

## 開発・運用

変更を公開サイトに反映する手順（この順序で実行します）:

```bash
npm test
npm run typecheck
npx opennextjs-cloudflare build
npx wrangler deploy
```
