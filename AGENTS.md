<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## NewsBrain運用ルール（恒久・ユーザー指示）

- 機能の追加・変更をGitHub（`kiikokira/newsbrain` の `main`）に反映したら、必ずスマホ（公開サイト https://newsbrain.kiiko2641.workers.dev）にも反映する。
- 手順：`npm test` → `npm run typecheck` → `npx opennextjs-cloudflare build` → `npx wrangler deploy`。成功したら公開URLで動作確認する。
- 文書のみの変更（台帳・設計書など）でアプリ本体が変わらない場合はデプロイ不要。ただしGitHubへのpushは行う。
- 適用範囲：どのセッション・どのエージェントでも必ずこのルールに従う。セッション終了時に「ローカルのみで完了」にしない。
- アプリ本体の追加・変更は、そのセッション内で必ず「GitHubの `main` へpush → `npx opennextjs-cloudflare build` → `npx wrangler deploy` → 公開URLで動作確認」まで完了させる。完了メニュー（finishing-a-development-branch等）で停止せず、ユーザーが明示的に「ローカル止め」「pushしない」と指示した場合のみ中断する。
- スマホ実機で確認できない項目は「未確認」と明記し、確認済みと偽らない。
