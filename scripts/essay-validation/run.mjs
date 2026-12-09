#!/usr/bin/env node
/**
 * PART1 essay validation runner (Task 3 foundation, Task 8 live run).
 *
 *   node scripts/essay-validation/run.mjs --dry-run
 *     fixtures.json の形式検証のみ（prod 未接続でも PASS する）。
 *
 *   node scripts/essay-validation/run.mjs --prod <baseUrl> [--model-grade <model>] [--repeat 3] [--out <path>]
 *     POST <baseUrl>/api/analyze/grade に12件×repeat回投げ、
 *     再採点最大差・Neurons・hallucinationFlags を集計する。
 *     生採点 route は Task 5 で実装するため、現時点では --dry-run のみ PASS すればよい。
 *     Task 8 で本番実行する。秘密鍵は送信・出力しない。
 *
 * 終了コード: 0=PASS, 1=検証失敗, 2=prod 未接続/route 未実装。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES_PATH = join(HERE, "fixtures.json");

const ESSAY_KINDS = ["discovery", "analysis", "proposal"];
const ESSAY_AXES = ["essence", "logic", "multi", "originality", "evidence", "solution"];
const EXPECTED_RANKS = ["high", "mid", "low"];

// 設計書 5.6 の暫定単価（Neurons/1k文字）。実測 usage が無い場合の推定専用。
const NEURONS_PER_1K = { gemma: 1.2, "gpt-oss": 4.5, glm: 0.8, other: 2.0 };

function fail(msg) {
  console.error(`FAIL: ${msg}`);
}

function loadFixtures() {
  const errors = [];
  let doc;
  try {
    doc = JSON.parse(readFileSync(FIXTURES_PATH, "utf8"));
  } catch (e) {
    return { errors: [`fixtures.json が読めない/壊れている: ${e.message}`] };
  }
  const cases = doc.cases;
  if (!Array.isArray(cases)) errors.push("top-level cases が配列ではない");
  else {
    if (cases.length !== 12) errors.push(`件数が12ではない: ${cases.length}`);
    const ids = new Set();
    for (const [i, c] of cases.entries()) {
      const tag = c?.id ?? `#${i}`;
      if (!c || typeof c !== "object") { errors.push(`${tag}: オブジェクトではない`); continue; }
      if (ids.has(c.id)) errors.push(`${tag}: id重複`);
      ids.add(c.id);
      if (!ESSAY_KINDS.includes(c.kind)) errors.push(`${tag}: kind不正 (${c.kind})`);
      if (typeof c.articleRef !== "string" || !c.articleRef) errors.push(`${tag}: articleRef欠落`);
      if (typeof c.question !== "string" || !c.question.trim()) errors.push(`${tag}: question欠落`);
      else if (c.question.length > 300) errors.push(`${tag}: questionが300字超 (${c.question.length})`);
      if (!Array.isArray(c.axes) || c.axes.length < 3 || c.axes.length > 4)
        errors.push(`${tag}: axesは3〜4件 (${JSON.stringify(c.axes)})`);
      else {
        if (new Set(c.axes).size !== c.axes.length) errors.push(`${tag}: axes重複あり`);
        for (const a of c.axes)
          if (!ESSAY_AXES.includes(a)) errors.push(`${tag}: axes不正 (${a})`);
        const hints = c.rubricHints ?? {};
        for (const a of c.axes) {
          const h = hints[a];
          if (typeof h !== "string" || !h.trim()) errors.push(`${tag}: rubricHints[${a}]欠落`);
          else if (h.length > 200) errors.push(`${tag}: rubricHints[${a}]が200字超`);
        }
      }
      if (typeof c.excerpt !== "string" || !c.excerpt.trim()) errors.push(`${tag}: excerpt欠落`);
      else if (c.excerpt.length > 400) errors.push(`${tag}: excerptが400字超 (${c.excerpt.length})`);
      if (typeof c.answer !== "string" || !c.answer.trim()) errors.push(`${tag}: answer欠落`);
      else if (c.answer.length > 2000) errors.push(`${tag}: answerが2000字超 (grade入力上限超過)`);
      if (!EXPECTED_RANKS.includes(c.expectedRank))
        errors.push(`${tag}: expectedRank不正 (${c.expectedRank})`);
    }
  }
  return { doc, errors };
}

function runDryRun() {
  const { doc, errors } = loadFixtures();
  if (errors.length > 0) {
    for (const e of errors) fail(e);
    console.error(`\n--dry-run: FAIL (${errors.length}件)`);
    process.exit(1);
  }
  const byRank = { high: 0, mid: 0, low: 0 };
  for (const c of doc.cases) byRank[c.expectedRank]++;
  console.log(`--dry-run: PASS (12件: high=${byRank.high} mid=${byRank.mid} low=${byRank.low})`);
  console.log(`期待: ${doc.expectations.highFloor} / ${doc.expectations.lowCeil}`);
  console.log(`期待: ${doc.expectations.lengthInversion} / ${doc.expectations.fairnessAltViewpoint}`);
}

function rateFor(model) {
  const m = (model ?? "").toLowerCase();
  if (m.includes("gemma")) return NEURONS_PER_1K.gemma;
  if (m.includes("gpt-oss") || m.includes("120b")) return NEURONS_PER_1K["gpt-oss"];
  if (m.includes("glm")) return NEURONS_PER_1K.glm;
  return NEURONS_PER_1K.other;
}

/** 実測 usage が無い場合の暫定推定（Task 8 で実測値に置換）。 */
function estimateNeurons(requestChars, responseChars, model) {
  return ((requestChars + responseChars) / 1000) * rateFor(model);
}

async function postGrade(baseUrl, c, model, timeoutMs) {
  const body = {
    answer: c.answer,
    question: c.question,
    kind: c.kind,
    axes: c.axes,
    rubricHints: c.rubricHints,
    excerpt: c.excerpt,
    ...(model ? { model } : {}),
  };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/analyze/grade`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非JSONは下で扱う */ }
    return { status: res.status, json, textLength: text.length, requestChars: JSON.stringify(body).length };
  } finally {
    clearTimeout(t);
  }
}

async function runProd(baseUrl, model, repeat, outPath) {
  const { errors, doc } = loadFixtures();
  if (errors.length > 0) {
    for (const e of errors) fail(e);
    process.exit(1);
  }
  // 疎通確認：route 未実装（Task 5 前）なら正直に exit 2。
  const probe = await postGrade(baseUrl, doc.cases[0], model, 120_000).catch((e) => ({ error: e }));
  if (probe.error || (probe.status !== 200 && probe.status !== 201)) {
    const reason = probe.error
      ? `接続失敗 (${probe.error.cause?.code ?? probe.error.name}: ${probe.error.message})`
      : `HTTP ${probe.status} (grade essay route 未実装の可能性)`;
    console.error(`prod 疎通不可: ${reason}`);
    console.error("Task 5 の route 実装後に Task 8 で再実行すること。");
    process.exit(2);
  }

  const results = [];
  for (const c of doc.cases) {
    const trials = [];
    for (let r = 0; r < repeat; r++) {
      // 同時実行1（withSlot相当）：直列に投げる。
      const res = await postGrade(baseUrl, c, model, 120_000).catch((e) => ({ error: String(e) }));
      if (res.error || res.status !== 200) {
        trials.push({ ok: false, error: res.error ?? `HTTP ${res.status}` });
        continue;
      }
      const g = res.json ?? {};
      const usage = g.usage ?? g.meta?.usage ?? null;
      const measured = typeof usage?.measured === "number" ? usage.measured
        : typeof usage?.neurons === "number" && usage?.estimated === false ? usage.neurons
        : null;
      const neurons = measured ?? estimateNeurons(res.requestChars, res.textLength, model ?? g.model);
      trials.push({
        ok: true,
        total: g.total ?? null,
        max: g.max ?? null,
        confidence: g.confidence ?? null,
        hold: g.hold ?? null,
        hallucinationFlags: g.hallucinationFlags ?? "n/a",
        neurons,
        neuronsEstimated: measured == null,
      });
    }
    const totals = trials.filter((t) => t.ok && typeof t.total === "number").map((t) => t.total);
    const maxDiff = totals.length >= 2 ? Math.max(...totals) - Math.min(...totals) : null;
    results.push({ id: c.id, expectedRank: c.expectedRank, trials, maxDiff });
    const summary = totals.length > 0 ? `total=[${totals.join(",")}] maxDiff=${maxDiff}` : "全試行失敗";
    console.log(`${c.id}: ${summary}`);
  }

  // 順序制約の照合（12点換算）。
  const scaled = (id) => {
    const r = results.find((x) => x.id === id);
    const t = r?.trials.find((x) => x.ok && typeof x.total === "number" && typeof x.max === "number");
    return t ? (t.total / t.max) * 12 : null;
  };
  const checks = [
    { name: "highFloor(f01,f05,f08,f11 ≥10/12)", pass: ["f01-excellent-discovery", "f05-short-essence", "f08-alt-viewpoint", "f11-proposal-good"].every((id) => (scaled(id) ?? -1) >= 10) },
    { name: "lowCeil(f07,f10 ≤6/12)", pass: ["f07-fact-misread", "f10-essence-off"].every((id) => (scaled(id) ?? 99) <= 6) },
    { name: "lengthInversion(f05>f06)", pass: (scaled("f05-short-essence") ?? -1) > (scaled("f06-long-redundant") ?? 99) },
    { name: "reproducibility(maxDiff≤2)", pass: results.every((r) => r.maxDiff == null || r.maxDiff <= 2) },
  ];
  for (const ch of checks) console.log(`check ${ch.name}: ${ch.pass ? "PASS" : "FAIL(暫定・要確認)"}`);

  const report = {
    version: 1,
    baseUrl,
    model: model ?? "(server default)",
    repeat,
    measuredAt: new Date().toISOString(),
    results,
    checks: checks.map((c) => ({ name: c.name, pass: c.pass })),
  };
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\n結果を保存: ${outPath}`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes("--dry-run")) {
    runDryRun();
    return;
  }
  const prodIdx = args.indexOf("--prod");
  if (prodIdx !== -1) {
    const baseUrl = args[prodIdx + 1];
    if (!baseUrl || baseUrl.startsWith("--")) {
      fail("--prod の次に baseUrl が必要（例: --prod https://newsbrain.kiiko2641.workers.dev）");
      process.exit(1);
    }
    const opt = (name, def) => {
      const i = args.indexOf(name);
      return i !== -1 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def;
    };
    const model = opt("--model-grade", null);
    const repeat = Number(opt("--repeat", "3")) || 3;
    const outPath = resolve(opt("--out", join(HERE, `results-${new Date().toISOString().slice(0, 10)}.json`)));
    runProd(baseUrl, model, repeat, outPath).catch((e) => {
      fail(`prod 実行中に例外: ${e?.message ?? e}`);
      process.exit(1);
    });
    return;
  }
  console.log("使い方:");
  console.log("  node scripts/essay-validation/run.mjs --dry-run");
  console.log("  node scripts/essay-validation/run.mjs --prod <baseUrl> [--model-grade <model>] [--repeat 3] [--out <path>]");
  process.exit(1);
}

main();
