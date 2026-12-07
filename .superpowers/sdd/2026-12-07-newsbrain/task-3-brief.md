# Task 3 brief — URL取得（SSRF対策）

**Files:**
- Create: `app/api/article/fetch/route.ts`, `lib/fetchArticle.ts`, `lib/ssrf.ts`
- Test: `tests/ssrf.test.ts`

**Interfaces:**
- Consumes: なし
- Produces: `POST /api/article/fetch {url} -> {title,site,publishedAt,excerpt,chars} | {error, code}`, `isAllowedUrl(url:string):boolean`, `resolveAndValidate(url)` in `lib/ssrf.ts`

Global Constraints (verbatim):
- URL取得はサーバー側のみ、http/httpsのみ許可、localhost・プライベートIP・169.254.169.254拒否、リダイレクト後再検証、タイムアウト10秒、最大2MB、HTML以外拒否
- 記事の全文の無条件複製・再配布をしない、本文全文カラムを持たない、抜粋500字×3件＋要約のみ永続化
- 失敗時は本文貼付へ誘導しアプリは落とさない

Steps:
- [ ] Step 1: Write failing test tests/ssrf.test.ts exactly as plan (file://, localhost, 127.0.0.1, 10/192.168, 169.254.169.254, ftp拒否、https許可)
- [ ] Step 2: Run `npx vitest run tests/ssrf.test.ts` expecting FAIL
- [ ] Step 3: Implement `isAllowedUrl(), resolveAndValidate()`＋fetch route。DNS解決後に私IP・CGNAT・メタデータ拒否、リダイレクト最大3・毎回再検証、10秒・2MB・content-type htmlのみ、cheerioでtitle/site/date/本文抽出、抜粋500字×3まで、失敗はcode付きJSON
- [ ] Step 4: Run `npx vitest run tests/ssrf.test.ts && npx tsc --noEmit` expecting PASS
- [ ] Step 5: Commit `feat: safe article fetch`

Notes from controller:
- Task2で lib/ollama-server.ts がサーバー専用になった。今回の取得系もサーバー専用にし、クライアントからは /api/article/fetch のみ呼ぶこと。lib/ssrf.ts がNodeのdns/netを使う場合は "server-only" にし、クライアントにバンドルされないよう分離すること。
- cheerio等を追加する場合は package.json に追加し、ビルドを通すこと。
- BASE: e58a8bd83dc8a7af9cfdbbb25171fa568daacdc0
