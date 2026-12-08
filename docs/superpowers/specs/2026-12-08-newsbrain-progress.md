# NewsBrain 完成までの台帳（セッションを跨いで継続）

最終目標：無料枠・PC電源不要・スマホ快適なNewsBrainをCloudflare上に完成。

## 済み
- [x] D1作成・ID設定・0001適用（articles/terms/nodes/edges/quizzes/attempts/learn_events/categories/ai_usage）
- [x] lib/ai（台帳・ガード・provider・routeChat・store）＋ /api/ai/models, usage, verify
- [x] 全分析APIをクラウド対応（overview/terms/impacts/outlook/quiz/grade/relations/ask/coach）
- [x] PWA（manifest/SW）＋スマホ下部ナビ＋セーフエリア
- [x] 設定にモデル選択・疎通検証・使用量表示
- [x] 3モデル接続OK（Playgroundで確認）
- [x] npm test 150通過・typecheck通過

## 残り
- [x] 0002_auth（users/sessions＋各表にuser_id）適用
- [x] 認証API（setup/login/logout/me、PBKDF2＋httpOnly cookie）
- [x] D1同期API（articles/categories/terms/nodes/edges/quizzes/attempts/learnEventsのpull/push、user_id分離）
- [x] クライアント同期UI（設定に登録・ログイン・保存・取得・ログアウト）
- [x] デプロイ設定（@opennextjs/cloudflare＋build＋wrangler deploy）
- [x] 本番公開 https://newsbrain.kiiko2641.workers.dev（D1/AI束縛OK・/api/auth/meがd1応答）
- [x] 全モデル疎通OK（verifyで gemma/gpt-oss/glm が「接続OK」実測Neurons記録）
- [ ] 概要分析の本番502原因特定・修正（調査済み・修正済み）
  - 原因1：推論モデルがcontent=null＋reasoning欄に思考を出す → reasoningフォールバック＋thinking無効化で解決
  - 原因2：クイズ厳密検証に落ちる表記ゆれ（〇/◯等）→ 正規化パーサで解決、5問化（quiz-v2）
- [x] 最終検証：本番で概要・用語・影響・展望・クイズ5問・採点・関連・質問・コーチの全9APIが実AIで動作確認済み
- [x] 使用量：212/10000 Neurons（2.1%）・残9788・manifest/sw/topとも200

## 残り（ユーザー側の操作）
- [ ] 公開URLで設定→パスワード登録→クラウドに保存（初回のみ）
- [ ] iPhoneで開いてホーム画面追加・下部ナビ確認（実機確認）
- [x] 下部ナビを ホーム・ニュース・復習・分析・その他 に変更（知識・マップは「その他」から利用）
- [x] 下部ナビの分析枠をライブラリに変更（ホーム・ニュース・復習・ライブラリ・その他、重複解消）
- [x] GitHub Actions CI追加（push/PRでtest・typecheck・build、初回run成功）

ルール：既存の正常動作を壊さない。未完成を完成と偽らない。有料誘導なし。
