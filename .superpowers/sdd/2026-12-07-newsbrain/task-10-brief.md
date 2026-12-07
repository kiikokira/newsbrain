# Task 10 brief — 質問・コーチ・ホーム提案

Files: app/api/analyze/ask/route.ts, app/api/analyze/coach/route.ts, app/ask/page.tsx, app/coach/page.tsx, app/page.tsx実装, lib/retrieve.ts. Test tests/retrieve.test.ts (max5 grounded ids).

Interfaces: retrieve(query,limit=5), POST /api/analyze/ask {q}->{answer,usedIds[]}, POST /api/analyze/coach->{suggestions[<=3]}.

Global: キーワード/カテゴリ/新しさのみ（Embeddingなし）、保存5件まで要約同梱、利用記事ID付記、不足時は追加案内、外部検索偽装なし。ホームは件数・未復習・最近・履歴・カテゴリ別＋今日のおすすめ最大3件、0件時は初回案内.

Verify vitest + build, commit `feat: ask coach home`. BASE c3eb680.
