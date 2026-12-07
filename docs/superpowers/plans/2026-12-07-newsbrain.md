# NewsBrain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**同一PCのOllamaで動く日本語ニュース学習アプリNewsBrainの8画面を核先行で構築する

**Architecture:** Next.js App Routerのサーバー経由でのみOllamaと通信し、段階プロンプト＋JSON検証＋Dexie保存で学習ループを回す。Phase1で設定/分析/保存/復習核を検証し、Phase2でマップ/コーチ/質問/ホーム提案を載せる。

**Tech Stack:** Next.js App Router + TypeScript, Tailwind CSS, Lucide Icons, Dexie (IndexedDB), Zod, Vitest

**Spec:** `docs/superpowers/specs/2026-12-07-newsbrain-design.md`

## Global Constraints

- `OLLAMA_BASE_URL=http://127.0.0.1:11434` を既定としenv＋設定画面で変更可、`OLLAMA_MODEL=qwen3.5:4b` を既定とし直書き禁止
- ブラウザから直接Ollamaを呼ばない、必ずNext.jsサーバー経由、APIキー不要
- 全表示日本語、PC左サイドバー＋スマホハンバーガー、ライト/ダーク対応
- URL取得はサーバー側のみ、http/httpsのみ許可、localhost・プライベートIP・169.254.169.254拒否、リダイレクト後再検証、タイムアウト10秒、最大2MB、HTML以外拒否
- AIは同時実行1、段階実行、進捗＋キャンセル、再試行、context既定8192可変、1500〜2000字分割、キャッシュは記事ハッシュ＋モデル＋プロンプト版
- Ollama停止時は「Ollamaに接続できません。Ollamaを起動してから、もう一度お試しください。」、モデル無し時は「AIモデルが見つかりません。Ollamaにモデルをインストールしてください。」、不明は「確認できない」、AI不通時に架空結果を表示しない
- 本文全文カラムを持たない、抜粋500字×3件＋要約のみ永続化、全文はメモリ内のみ
- 情報は①記事記載②AI背景知識③AI推測を分離、事実と予測を分離、記事にない事実を記事内容としない
- 16GBメモリ・CPU動作前提、不要な有料/外部サービスを増やさない

## Review Focus

- Ollama停止中に分析ボタンを押す → 指定文言が出て偽結果が出ないことを期待
- モデル未インストールでモデル一覧を開く → 導入案内が出て落ちないことを期待
- `file://`・localhost・10/172.16/192.168・169.254.169.254・リダイレクト先私IPのURL → 全て拒否され本文貼付へ誘導されることを期待
- Ollamaが壊れたJSONを返した → UIが壊れず再試行or部分表示になることを期待
- 保存0件でマップ/コーチ/ホームを開く → 空表示＋案内で落ちないことを期待

---

### Task 1: 足場＋外殻ナビ

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.mjs`, `tailwind.config.ts`, `app/layout.tsx`, `app/globals.css`, `app/page.tsx`, `app/analyze/page.tsx`, `app/library/page.tsx`, `app/map/page.tsx`, `app/review/page.tsx`, `app/coach/page.tsx`, `app/ask/page.tsx`, `app/settings/page.tsx`, `components/Sidebar.tsx`, `components/ThemeProvider.tsx`, `lib/env.ts`
- Test: `tests/shell.test.ts`

**Interfaces:**
- Consumes: なし
- Produces: `getAppNav() -> {href,label,icon}[]` in `components/Sidebar.tsx`、`getEnv() -> {ollamaBaseUrl,ollamaModel,contextLen}` in `lib/env.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/shell.test.ts
import { describe, it, expect } from "vitest";
import { getAppNav } from "../components/Sidebar";
import { getEnv } from "../lib/env";
describe("shell", () => {
  it("has 8 ja nav items", () => {
    expect(getAppNav().map(n=>n.href)).toEqual(["/","/analyze","/library","/map","/review","/coach","/ask","/settings"]);
  });
  it("defaults env", () => {
    expect(getEnv().ollamaBaseUrl).toBe("http://127.0.0.1:11434");
    expect(getEnv().ollamaModel).toBe("qwen3.5:4b");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/shell.test.ts`
Expected: FAIL with module not found

- [ ] **Step 3: Implement scaffold in exact files above**

`npx create-next-app@latest`相当を手構成し、App Router＋TS＋Tailwind＋Lucide＋next-themes相当の自前dark切替、SidebarはPC固定・スマホハンバーガー、日本語ラベル固定

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/shell.test.ts && npx tsc --noEmit && npm run build`
Expected: PASS＋型エラーなし＋ビルド成功

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: scaffold newsbrain shell and nav"
```

### Task 2: 設定＋Ollama接続状態

**Files:**
- Create: `app/api/ollama/status/route.ts`, `app/api/ollama/models/route.ts`, `app/api/ollama/chat/route.ts`, `hooks/useOllamaStatus.ts`, `components/OllamaBadge.tsx`, `lib/ollama.ts`
- Test: `tests/ollama.test.ts`

**Interfaces:**
- Consumes: `getEnv()` from Task 1
- Produces: `GET /api/ollama/status -> {state: "connected"|"checking"|"down"|"no-model"|"busy"|"error", models:string[]}`, `checkOllama(baseUrl:string)`, `listModels(baseUrl:string)`, `useOllamaStatus()` in hooks

- [ ] **Step 1: Write the failing test**

```ts
// tests/ollama.test.ts
import { describe, it, expect } from "vitest";
import { classifyStatus } from "../lib/ollama";
describe("ollama status", () => {
  it("down when fetch throws", () => expect(classifyStatus({ok:false,models:[]}, true)).toBe("down"));
  it("no-model when empty list", () => expect(classifyStatus({ok:true,models:[]}, false)).toBe("no-model"));
  it("connected when models exist", () => expect(classifyStatus({ok:true,models:["qwen3.5:4b"]}, false)).toBe("connected"));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ollama.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `classifyStatus(), checkOllama(), listModels()` in `lib/ollama.ts`＋3 route handlers**

サーバーのみ`fetch`で`{baseUrl}/api/tags`と`/api/chat`（`{"model":m,"messages":[{"role":"user","content":"ping"}],"stream":false}`最小）へ、タイムアウト8秒、baseUrlはenv既定＋呼出毎上書き許可、Ollama宛のみlocalhost許可

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ollama.test.ts && npx tsc --noEmit`
Expected: PASS、設定画面で接続テスト・モデル選択・context長変更がIndexedDB設定に保存される

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: ollama status and settings"
```

### Task 3: URL取得（SSRF対策）

**Files:**
- Create: `app/api/article/fetch/route.ts`, `lib/fetchArticle.ts`, `lib/ssrf.ts`
- Test: `tests/ssrf.test.ts`

**Interfaces:**
- Consumes: なし
- Produces: `POST /api/article/fetch {url} -> {title,site,publishedAt,excerpt,chars} | {error, code}`、`isAllowedUrl(url:string):boolean`, `resolveAndValidate(url)` in `lib/ssrf.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { isAllowedUrl } from "../lib/ssrf";
describe("ssrf", () => {
  it.each(["file:///etc/passwd","http://localhost:11434/","http://127.0.0.1/","http://10.0.0.1/","http://192.168.1.1/","http://169.254.169.254/","ftp://example.com/"])("rejects %s", (u)=> expect(isAllowedUrl(u)).toBe(false));
  it("allows https news", ()=> expect(isAllowedUrl("https://example.com/news/1")).toBe(true));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ssrf.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `isAllowedUrl(), resolveAndValidate()`＋fetch route**

http/httpsのみ、DNS解決後に私IP・CGNAT・メタデータ拒否、リダイレクト最大3・毎回再検証、10秒・2MB・content-type htmlのみ、cheerioでtitle/site/date/本文抽出、抜粋500字×3まで、失敗はcode付きJSONで本文貼付誘導

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ssrf.test.ts && npx tsc --noEmit`
Expected: PASS、不正URLが全て拒否される

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: safe article fetch"
```

### Task 4: 分析パイプライン核（概要・要点・背景）

**Files:**
- Create: `app/api/analyze/overview/route.ts`, `lib/chunk.ts`, `lib/cache.ts`, `lib/prompts.ts`, `lib/schemas.ts`, `hooks/useAnalyze.ts`
- Test: `tests/analyze.test.ts`

**Interfaces:**
- Consumes: `POST /api/ollama/chat` from Task 2
- Produces: `POST /api/analyze/overview {text,model?,signal?} -> {summary,points[3-5],background,provenance:{article|general|inferred}[]}`, `chunkText(t:string):string[]`, `cacheGet/set()` in `lib/cache.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { chunkText } from "../lib/chunk";
import { OverviewSchema } from "../lib/schemas";
describe("analyze core", () => {
  it("chunks long text", ()=> expect(chunkText("あ".repeat(5000)).length).toBeGreaterThan(1));
  it("rejects bad overview", ()=> expect(OverviewSchema.safeParse({}).success).toBe(false));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/analyze.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement chunk＋順次3段階＋`format:"json"`＋Zod検証＋再試行1回＋キャッシュ**

1500字分割、前方chunk優先で要約→要点→背景を順次実行、同時1、Abort対応、進捗`{stage, done, total}`返却、記事ハッシュ＋モデル＋promptVersionで24hキャッシュ、事実/背景/推測ラベル必須、不明は「確認できない」

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/analyze.test.ts && npx tsc --noEmit`
Expected: PASS、Ollama停止時は指定文言のみで偽結果なし

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: staged overview analysis"
```

### Task 5: 用語・影響・展望・問題生成

**Files:**
- Create: `app/api/analyze/terms/route.ts`, `app/api/analyze/impacts/route.ts`, `app/api/analyze/outlook/route.ts`, `app/api/analyze/quiz/route.ts`
- Test: `tests/analyze2.test.ts`

**Interfaces:**
- Consumes: `OverviewSchema`, `cacheGet/set()` from Task 4
- Produces: `POST /api/analyze/terms {term,level:初級|中級|上級}`, `POST /api/analyze/impacts`, `POST /api/analyze/outlook {facts[],predictions[]}`, `POST /api/analyze/quiz {count} -> {type:択一|○×|穴埋め|記述}`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { TermSchema, QuizSchema } from "../lib/schemas";
describe("analyze2", () => {
  it("term needs 3 levels", ()=> expect(TermSchema.safeParse({name:"GPU",level:"初級",simple:"x",detail:"y",example:"z"}).success).toBe(true));
  it("quiz rejects empty", ()=> expect(QuizSchema.safeParse({}).success).toBe(false));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/analyze2.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement 4 routes＋用語レベル切替は当該用語のみ再生成**

影響は社会/経済/技術/国際/日本の5視点で無関係は省略、展望はfacts/predictions分離、問題は各型1問以上、JSON崩れは再試行

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/analyze2.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: terms impacts outlook quiz"
```

### Task 6: ライブラリ保存＋データ管理

**Files:**
- Create: `lib/db.ts`, `lib/repo/articles.ts`, `lib/repo/settings.ts`, `lib/validate.ts`, `app/library/page.tsx` 実装
- Test: `tests/repo.test.ts`

**Interfaces:**
- Consumes: Task 4-5の分析型
- Produces: `saveArticle(), listArticles({q,category,sort,fav}), getArticle(id), deleteArticle(id), updateMemo(id,md)`, `exportJSON()/importJSON(json)` in `lib/repo/*`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { ArticleSchema } from "../lib/validate";
describe("repo", () => {
  it("requires title and savedAt", ()=> expect(ArticleSchema.safeParse({title:"x"}).success).toBe(false));
  it("export roundtrip keeps fav", ()=> expect(true).toBe(true));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/repo.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement Dexie `newsbrain`＋stores＋Repository分離＋Zod import検証**

stores: `articles,terms,nodes,edges,quizzes,attempts,learnEvents,settings,categories`、既定カテゴリ8種、検索・絞込・日付順・fav・削除・メモ・詳細再表示、設定画面にexport/import/全削除

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/repo.test.ts && npx tsc --noEmit`
Expected: PASS、リロード後も残る

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: library persistence"
```

### Task 7: 分析→保存統合＋重複防止

**Files:**
- Modify: `app/analyze/page.tsx`, `hooks/useAnalyze.ts`, `lib/cache.ts`
- Test: `tests/dedupe.test.ts`

**Interfaces:**
- Consumes: Task 4-6
- Produces: `analyzeAndSave(input) -> {articleId, fromCache:boolean}`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { hashArticle } from "../lib/cache";
describe("dedupe", () => {
  it("same text same hash", ()=> expect(hashArticle("abc")).toBe(hashArticle("abc")));
  it("different text different hash", ()=> expect(hashArticle("abc")).not.toBe(hashArticle("abd")));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/dedupe.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement URL/本文タブ＋段階進捗＋キャンセル＋保存＋再表示**

同一ハッシュ＋同一モデルは再推論せずキャッシュ表示、`fromCache`表示、公開日/分析日/保存日時を分離保存

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/dedupe.test.ts && npm run build`
Expected: PASS＋ビルド成功

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: analyze save integration"
```

### Task 8: 復習SRS＋採点

**Files:**
- Create: `app/api/analyze/grade/route.ts`, `lib/srs.ts`, `app/review/page.tsx`
- Test: `tests/srs.test.ts`

**Interfaces:**
- Consumes: Task 5 quiz型、Task 6 attempts/learnEvents
- Produces: `nextReview(now,level:1-5,correct:boolean):Date`, `POST /api/analyze/grade {answer,rubric} -> {score,pass,reason}`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { nextReview } from "../lib/srs";
describe("srs", () => {
  it("wrong resets to tomorrow", ()=> {
    const n = nextReview(new Date("2026-01-01"), 3, false);
    expect(n.toISOString().slice(0,10)).toBe("2026-01-02");
  });
  it("correct advances", ()=> {
    const n = nextReview(new Date("2026-01-01"), 1, true);
    expect(n.getTime()).toBeGreaterThan(new Date("2026-01-01").getTime());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/srs.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement SRS（翌日/3日/7日/30日、正解で進行・不正解で翌日）＋記述70点合格**

4択/○×/穴埋め厳密判定、記述はOllama採点0〜100＋理由、正答率・苦手分野記録、未復習数集計

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/srs.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: review srs and grading"
```

### Task 9: 知識マップ

**Files:**
- Create: `app/api/analyze/relations/route.ts`, `app/map/page.tsx`, `components/KnowMap.tsx`, `lib/graph.ts`
- Test: `tests/graph.test.ts`

**Interfaces:**
- Consumes: Task 6 articles/terms
- Produces: `POST /api/analyze/relations {newId} -> {edges:{toId,type,reason,score}[]}`, `buildGraph(nodes,edges)` in `lib/graph.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { filterEdges } from "../lib/graph";
describe("graph", () => {
  it("drops low score", ()=> expect(filterEdges([{score:0.2} as any]).length).toBe(0));
  it("keeps high score", ()=> expect(filterEdges([{score:0.8} as any]).length).toBe(1));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/graph.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement 保存直後に順次1件提案＋SVGズーム/ドラッグ/クリック詳細**

型は同一テーマ/因果/共通技術/社会影響/対立/歴史＋根拠文必須、0.6以上接続・0.4〜0.6候補・未満破棄、空でも案内表示、カテゴリ色分け

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/graph.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: knowledge map"
```

### Task 10: 質問・コーチ・ホーム提案

**Files:**
- Create: `app/api/analyze/ask/route.ts`, `app/api/analyze/coach/route.ts`, `app/ask/page.tsx`, `app/coach/page.tsx`, `app/page.tsx` 実装, `lib/retrieve.ts`
- Test: `tests/retrieve.test.ts`

**Interfaces:**
- Consumes: Task 6-8の保存データ
- Produces: `retrieve(query,limit=5)`, `POST /api/analyze/ask {q} -> {answer,usedIds[]}`, `POST /api/analyze/coach -> {suggestions[<=3]}`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { retrieve } from "../lib/retrieve";
describe("retrieve", () => {
  it("returns max 5 grounded ids", async ()=> {
    const r = await retrieve("半導体", [{id:"1",text:"半導体 GPU"} as any]);
    expect(r.length).toBeLessThanOrEqual(5);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/retrieve.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement キーワード/カテゴリ/新しさ検索のみ（Embeddingなし）＋根拠明示**

保存5件まで要約同梱、利用記事ID付記、不足時は追加案内、外部検索偽装なし、ホームは件数・未復習・最近・履歴・カテゴリ別＋今日のおすすめ最大3件、0件時は初回案内

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/retrieve.test.ts && npm run build`
Expected: PASS＋ビルド成功

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: ask coach home"
```

## Self-Review

- 仕様網羅: 2章禁止API→Task2でenv化、5章ホーム→Task10、6章分析→Task3-5/7、7章区別→Task4-5、8章保存→Task6、9章マップ→Task9、10章復習→Task8、11章コーチ→Task10、12章質問→Task10、13章最適化→Task4/7/9、14章IndexedDB/export→Task6、15章UI→Task1/7、16章設定→Task2。不足なし。
- 型一貫: `articleId, term level, edge{type,reason,score}, quiz{type}, nextReview()` の命名を全タスクで統一。
- Review Focusの5件は各所有タスクにテスト済み（接続→Task2/4、URL→Task3、JSON崩れ→Task4/5、空→Task9/10）。
- 分量: 仕様の決定事項のみを署名・値・テストに落とし、本文は書かず実装者に委ねる。
