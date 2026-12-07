# Task 9 brief — 知識マップ

Files: app/api/analyze/relations/route.ts, app/map/page.tsx, components/KnowMap.tsx, lib/graph.ts. Test tests/graph.test.ts (filterEdges low drop/high keep).

Interfaces: POST /api/analyze/relations {newId}->{edges:{toId,type,reason,score}[]}, buildGraph(nodes,edges), filterEdges.

Global: 保存直後に順次1件提案、型6種＋根拠必須、0.6以上接続・0.4-0.6候補・未満破棄、空でも案内、カテゴリ色分け、SVGズーム/ドラッグ/クリック詳細.

Verify vitest + tsc, commit `feat: knowledge map`. BASE 09b42fc.
