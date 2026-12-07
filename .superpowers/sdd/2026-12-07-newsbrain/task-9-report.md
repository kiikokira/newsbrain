# Task 9 report — 知識マップ

## Status
Done. TDD red (module missing) → green. `npx vitest run` 10 files / 89 tests PASS, `npx tsc --noEmit` PASS. Committed.

## Commits
- `feat: knowledge map` (c3eb680, BASE 09b42fc)

## Test summary
- `tests/graph.test.ts` (new, 2 tests): low score 0.2 dropped / high score 0.8 kept — both PASS.
- Full suite: 10 files / 89 tests PASS (existing 87 + new 2). tsc clean.

## Implementation
- `lib/graph.ts` (new, client-safe): `CONNECT_THRESHOLD=0.6` / `CANDIDATE_THRESHOLD=0.4`、`classifyScore`（接続/候補/破棄）、`filterEdges`（0.4未満を破棄・0.4以上保持）、`splitEdges`、`categoryColor`（既定8カテゴリ固定色＋未知はハッシュ割当）、`buildGraph`（id昇順の円配置、未知ノード参照・自己辺・破棄辺を除外）。
- `lib/schemas.ts`: `RELATION_TYPES` 6種（同一テーマ/因果/共通技術/社会影響/対立/歴史）＋`RelationEdgeSchema`（toId/type/reason必須・score 0〜1）＋`RelationsSchema` 追加。
- `lib/prompts.ts`: `RELATIONS_PROMPT_VERSION="relations-v1"`＋`RELATIONS_SYSTEM`/`buildRelationsMessages` 追加。
- `app/api/analyze/relations/route.ts` (new): `POST {newId?, text, candidates[{id,title,summary?,category?}], model?, baseUrl?}` → `{newId, edges[{toId,type,reason,score}], fromCache}`。前方chunk優先・サーバー内ミューテックス（同時1）・24hキャッシュ・format:"json"＋Zod＋修復再試行1回。候補外ID除外・0.4未満破棄・候補空でも `{edges:[]}` 返却（空案内はUI側）。不通時は指定文言のみ502で偽結果なし。
- `components/KnowMap.tsx` (new, "use client"): SVG表示。ドラッグ移動・ホイール/ボタンズーム・リセット、ノードクリックで詳細（ラベル・カテゴリ・接続辺の型/根拠/スコア）、実線=接続・破線=候補、凡例＋閾値表示、ノード0件・辺0件でも案内文。
- `app/map/page.tsx` (rewrite, "use client"): 記事ノード自動補完、未提案最新記事への順次1件提案ボタン＋記事ごと提案ボタン（提案中は同時1に制限）、候補表示切替、辺の非表示/解除・削除、関連一覧。保存直後の提案フローはマップ画面の「未提案の最新記事」ボタンで順次処理する。

## Concerns
- 関連提案の起点はマップ画面の手動ボタン（未提案の最新記事→記事ごと再提案）。分析保存画面からの自動連動はしていない。自動化が必要なら `useAnalyze.analyzeAndSave` 成功後に relations を1件投げる拡張が要る。
- 候補（0.4〜0.6）も `edges` ストアに保存し表示切替で区別する設計。接続のみ永続化する方針なら保存時フィルタの変更が要る。
- `.superpowers/` は untracked のまま残し、commit 対象外とした（Task 8 と同様）。
