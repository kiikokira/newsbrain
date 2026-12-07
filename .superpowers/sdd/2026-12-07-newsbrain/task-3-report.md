# Task 3 report — URL取得（SSRF対策）

## What built
- `lib/ssrf.ts` (server-only, Node `dns`/`net` based, client must use `/api/article/fetch`):
  - `isAllowedUrl(url)` — http/https only, rejects `localhost`/`.localhost`, userinfo, private-IP literals
  - `isPrivateIp(ip)` — IPv4: 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16 (metadata 169.254.169.254), 100.64/10 CGNAT, 0/8, TEST-NETs, multicast/reserved; IPv6: ::1, ::, fe80::/10, fc00::/7, ff00::/8, ::ffff mapped
  - `resolveAndValidate(url, lookupFn?)` — re-resolves DNS every call, rejects if ANY resolved IP is private (throws `SsrfError` with `INVALID_URL`/`SSRF_BLOCKED`/`DNS_FAILED`)
- `lib/fetchArticle.ts` (server-only): `fetchArticle(url, fetchFn?, {lookup}?)` — per-hop `resolveAndValidate` incl. redirects (max 3, manual mode), 10s timeout, 2MB cap (header pre-check + streaming), HTML-only content-type, cheerio extraction (`title`/`site`/`publishedAt`), excerpt 500 chars x max 3, `chars` total; failures throw `ArticleError {code, status}` with paste-fallback message. No full-text persistence (excerpts only).
- `app/api/article/fetch/route.ts`: `POST {url} -> {title,site,publishedAt,excerpt,chars} | {error,code}` with status mapping (400/403/413/415/422/502/504).
- `cheerio ^1.2.0` added to dependencies.

## Tests (TDD)
- RED: wrote `tests/ssrf.test.ts` first (file://, ftp, localhost, 127.0.0.1, 10.x, 192.168.x, 169.254.169.254, [::1] reject; https/http allow; `resolveAndValidate` rejects all) — failed with "Cannot find module '../lib/ssrf'".
- GREEN: after implementation, `tests/ssrf.test.ts` 22/22 pass; full suite 42/42 (4 files); `npx tsc --noEmit` clean.
- Extra smoke (temp file, deleted after): mocked-fetch extraction, redirect-to-169.254.169.254 blocked with fetch called exactly once, UNSUPPORTED_CONTENT/INVALID_URL/PARSE_FAILED — 3/3 passed.

## Files changed (commit 58079c2 `feat: safe article fetch`)
- Added: `lib/ssrf.ts`, `lib/fetchArticle.ts`, `app/api/article/fetch/route.ts`, `tests/ssrf.test.ts`
- Modified: `package.json`, `package-lock.json` (cheerio)

## Self-review
- Verified: redirect chain re-validated per hop (smoke test proves blocked before 2nd fetch); no `body` full-text return; route never throws (all errors mapped to JSON); staged only task files.
- `server-only` npm package NOT used: it throws on any non-Next import and would break vitest; followed Task2 precedent (header comment + route-only imports).

## Concerns
- DNS→fetch TOCTOU remains (validate-then-fetch gap; no IP pinning/dial override). Fail-closed + per-hop re-validation mitigate; true pinning needs custom agent — suggest follow-up if threat model requires.
- Sandbox DNS hijacks all hostnames to 127.0.0.1, so live external fetch can't be verified here; production needs one real-URL check.

## Fix round 1 (commit e6b33fc)
1. Committed `fetchArticle` coverage in `tests/ssrf.test.ts` (injected `fetchFn` + `lookupFn`, hermetic — no real DNS): redirect-to-169.254.169.254 blocked with fetch called exactly once (per-hop re-validation), legit redirect followed, 4th redirect fails (max 3, 4 fetches), fake-timer 10s timeout maps to TIMEOUT/504, Content-Length>2MB and 9×256KB streaming both TOO_LARGE/413, PDF/missing-type UNSUPPORTED_CONTENT, excerpt 500×3 + `chars`. Total 32/32 (existing 22 intact + febf case + 9 new).
2. Mojibake verified as review-diff artifact, no functional change: working-tree and committed blobs of `lib/ssrf.ts`, `lib/fetchArticle.ts`, `app/api/article/fetch/route.ts`, `tests/ssrf.test.ts` are all valid UTF-8, no BOM, no `\uXXXX` escapes; grep shows raw Japanese strings intact (e.g. "このURLへの取得は許可されていません", "記事が大きすぎます（上限2MB）", "URLを指定してください"). Likely PowerShell Out-File/pager decoding on review side.
3. Optional done: `fe80::/10` now proper prefix-bit check (`(firstHextet & 0xffc0) === 0xfe80`), covers fe80–febf; covered by new `http://[febf::1]/news` reject case.
- Verification: `npx vitest run tests/ssrf.test.ts` 32/32 PASS, `npx tsc --noEmit` clean.
