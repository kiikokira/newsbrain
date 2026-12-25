// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from "vitest";
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import ObjectiveQuestion from "../components/ObjectiveQuestion";
import ObjectiveFeedback from "../components/ObjectiveFeedback";
import type {
  ObjectiveFeedback as PersonalFeedback,
  ObjectiveQuiz,
} from "../lib/schemas";
import type { ObjectiveResponse } from "../lib/objective-grading";
import { skillForFormat, skillLabel } from "../lib/objective-quiz";
import { OBJECTIVE_FEEDBACK_ERROR_FALLBACK } from "../lib/objective-feedback-client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const choiceQuiz: ObjectiveQuiz = {
  mode: "choice",
  format: "key_point",
  prompt: "筆者の最も伝えたい主張はどれか。",
  options: [
    { id: "o1", text: "表面的なテーマ" },
    { id: "o2", text: "本質的な主張" },
    { id: "o3", text: "本文にない主張" },
  ],
  answerId: "o2",
  explanation: {
    correct: "本文で本質的な主張として述べられている。",
    wrongChoices: [
      { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ],
    essayTip: "主張とテーマを区別する。",
    background: "背景知識の説明。",
  },
};

const orderQuiz: ObjectiveQuiz = {
  mode: "order",
  format: "cause_order",
  prompt: "原因から結果まで正しい順に並べよ。",
  items: [
    { id: "a", text: "項目A" },
    { id: "b", text: "項目B" },
    { id: "c", text: "項目C" },
  ],
  answerOrder: ["a", "b", "c"],
  explanation: {
    correct: "原因→発生→結果の順である。",
    pitfalls: ["結果を原因と取り違えない。", "途中の段階を飛ばさない。"],
    essayTip: "因果の順序を追う。",
    background: "背景知識。",
  },
};

const classifyQuiz: ObjectiveQuiz = {
  mode: "classify",
  format: "fact_opinion_inference",
  prompt: "各文を事実・意見・推測に分類せよ。",
  groups: [
    { id: "fact", label: "事実" },
    { id: "opinion", label: "意見" },
    { id: "inference", label: "推測" },
  ],
  items: [
    { id: "c1", text: "事実文" },
    { id: "c2", text: "意見文" },
    { id: "c3", text: "推測文" },
  ],
  answer: { c1: "fact", c2: "opinion", c3: "inference" },
  explanation: {
    correct: "客観的記述・評価・見通しを区別する。",
    essayTip: "事実と意見を分ける。",
    background: "背景知識。",
  },
};

const matchQuiz: ObjectiveQuiz = {
  mode: "match",
  format: "perspectives",
  prompt: "立場と当てはまる考え方を対応させよ。",
  lefts: [
    { id: "l1", text: "政府" },
    { id: "l2", text: "企業" },
    { id: "l3", text: "住民" },
  ],
  rights: [
    { id: "r1", text: "規制したい" },
    { id: "r2", text: "両立したい" },
    { id: "r3", text: "心配だ" },
  ],
  answer: { l1: "r1", l2: "r2", l3: "r3" },
  explanation: {
    correct: "各立場の関心に沿って対応する。",
    essayTip: "立場ごとの利害を整理する。",
    background: "背景知識。",
  },
};

const relationQuiz: ObjectiveQuiz = {
  mode: "relation",
  format: "relation_sort",
  prompt: "関係図の各矢印に当てはまるラベルを選べ。",
  nodes: [
    { id: "n1", text: "CO2増加" },
    { id: "n2", text: "気温上昇" },
    { id: "n3", text: "異常気象" },
  ],
  edges: [
    { id: "e1", from: "n1", to: "n2", options: ["原因", "結果"], answer: "原因" },
    { id: "e2", from: "n2", to: "n3", options: ["原因", "結果"], answer: "原因" },
  ],
  explanation: {
    correct: "CO2増加が気温上昇を引き起こし、異常気象を増やす。",
    essayTip: "因果の連鎖を図で表す。",
    background: "背景知識。",
  },
};

function buttons(scope: ParentNode): HTMLButtonElement[] {
  return Array.from(scope.querySelectorAll("button"));
}

function findButton(scope: ParentNode, text: string): HTMLButtonElement {
  const match = buttons(scope).find((b) =>
    (b.textContent ?? "").includes(text),
  );
  if (!match) {
    throw new Error(
      `button not found: ${text}; candidates=${buttons(scope)
        .map((b) => b.textContent)
        .join(" | ")}`,
    );
  }
  return match;
}

function findButtonExact(scope: ParentNode, text: string): HTMLButtonElement {
  const match = buttons(scope).find(
    (b) => (b.textContent ?? "").replace(/✓/g, "").trim() === text,
  );
  if (!match) {
    throw new Error(
      `exact button not found: ${text}; candidates=${buttons(scope)
        .map((b) => b.textContent)
        .join(" | ")}`,
    );
  }
  return match;
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
}

interface Mounted {
  container: HTMLElement;
  unmount(): Promise<void>;
}

async function mount(element: React.ReactElement): Promise<Mounted> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function Harness({
  quiz,
  onChange,
}: {
  quiz: ObjectiveQuiz;
  onChange: (value: ObjectiveResponse) => void;
}): React.ReactElement {
  const [value, setValue] = useState<ObjectiveResponse | null>(null);
  return (
    <ObjectiveQuestion
      quiz={quiz}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

const mounted: Mounted[] = [];
afterEach(async () => {
  while (mounted.length > 0) {
    const m = mounted.pop();
    if (m) await m.unmount();
  }
});

async function mountHarness(
  quiz: ObjectiveQuiz,
): Promise<{ container: HTMLElement; onChange: ReturnType<typeof vi.fn> }> {
  const onChange = vi.fn();
  const m = await mount(<Harness quiz={quiz} onChange={onChange} />);
  mounted.push(m);
  return { container: m.container, onChange };
}

describe("ObjectiveQuestion", () => {
  it("choice: 選択肢タップで {mode:'choice', optionId} を通知し aria-pressed が付く", async () => {
    const { container, onChange } = await mountHarness(choiceQuiz);
    const option = findButton(container, "本質的な主張");
    expect(option.getAttribute("aria-pressed")).toBe("false");
    expect(option.className).toContain("min-h-11");

    await click(option);

    expect(onChange).toHaveBeenLastCalledWith({
      mode: "choice",
      optionId: "o2",
    });
    expect(option.getAttribute("aria-pressed")).toBe("true");
    expect(findButton(container, "表面的なテーマ").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("order: タップ順に order を追加し、再タップで取り除く（ドラッグなし）", async () => {
    const { container, onChange } = await mountHarness(orderQuiz);
    const a = findButton(container, "項目A");
    const b = findButton(container, "項目B");
    const c = findButton(container, "項目C");

    await click(a);
    await click(b);
    await click(c);
    expect(onChange).toHaveBeenLastCalledWith({
      mode: "order",
      order: ["a", "b", "c"],
    });
    expect(a.getAttribute("aria-pressed")).toBe("true");
    expect(a.textContent).toContain("1");
    expect(b.textContent).toContain("2");
    expect(c.textContent).toContain("3");

    await click(a);
    expect(onChange).toHaveBeenLastCalledWith({
      mode: "order",
      order: ["b", "c"],
    });
    expect(a.getAttribute("aria-pressed")).toBe("false");
    expect(b.textContent).toContain("1");
    expect(c.textContent).toContain("2");
  });

  it("classify: 各項目に事実／意見／推測ボタンがあり assignments が更新される", async () => {
    const { container, onChange } = await mountHarness(classifyQuiz);
    const c1 = container.querySelector('[role="group"][aria-label="事実文"]');
    const c2 = container.querySelector('[role="group"][aria-label="意見文"]');
    const c3 = container.querySelector('[role="group"][aria-label="推測文"]');
    expect(c1).not.toBeNull();
    expect(c2).not.toBeNull();
    expect(c3).not.toBeNull();
    if (!c1 || !c2 || !c3) return;

    expect(findButtonExact(c1, "事実")).toBeDefined();
    expect(findButtonExact(c1, "意見")).toBeDefined();
    expect(findButtonExact(c1, "推測")).toBeDefined();

    await click(findButtonExact(c1, "事実"));
    await click(findButtonExact(c2, "意見"));
    await click(findButtonExact(c3, "推測"));

    expect(onChange).toHaveBeenLastCalledWith({
      mode: "classify",
      assignments: { c1: "fact", c2: "opinion", c3: "inference" },
    });
    expect(findButtonExact(c1, "事実").getAttribute("aria-pressed")).toBe("true");
    expect(findButtonExact(c2, "意見").getAttribute("aria-pressed")).toBe("true");
    expect(findButtonExact(c3, "推測").getAttribute("aria-pressed")).toBe("true");
    expect(findButtonExact(c1, "意見").getAttribute("aria-pressed")).toBe("false");
  });

  it("match: 左→右で pairs[leftId]=rightId、使用済み右は再選択不可、別の左へ付け替え可能", async () => {
    const { container, onChange } = await mountHarness(matchQuiz);
    const l1 = findButton(container, "政府");
    const l2 = findButton(container, "企業");
    const r1 = findButton(container, "規制したい");
    const r2 = findButton(container, "両立したい");

    await click(l1);
    expect(l1.getAttribute("aria-pressed")).toBe("true");
    expect(r1.disabled).toBe(false);
    await click(r1);
    expect(onChange).toHaveBeenLastCalledWith({
      mode: "match",
      pairs: { l1: "r1" },
    });

    // 同じ左に選択中の使用済み右は再選択不可
    expect(r1.disabled).toBe(true);
    await click(l1);
    await click(r1);
    expect(onChange).toHaveBeenLastCalledWith({
      mode: "match",
      pairs: { l1: "r1" },
    });

    // 別の左を選び直せば付け替え可能
    await click(l2);
    expect(r1.disabled).toBe(false);
    await click(r1);
    expect(onChange).toHaveBeenLastCalledWith({
      mode: "match",
      pairs: { l2: "r1" },
    });
    expect(r1.disabled).toBe(true);

    // 使用済みではない右は空いている別の左へ割当可能
    await click(l1);
    expect(r2.disabled).toBe(false);
    await click(r2);
    expect(onChange).toHaveBeenLastCalledWith({
      mode: "match",
      pairs: { l1: "r2", l2: "r1" },
    });
    expect(r2.getAttribute("aria-pressed")).toBe("true");
    expect(r1.getAttribute("aria-pressed")).toBe("false");
  });

  it("relation: 各矢印にラベルボタンがあり labels[edgeId] が更新される", async () => {
    const { container, onChange } = await mountHarness(relationQuiz);
    const edge1 = container.querySelector(
      '[role="group"][aria-label="CO2増加 → 気温上昇"]',
    );
    const edge2 = container.querySelector(
      '[role="group"][aria-label="気温上昇 → 異常気象"]',
    );
    expect(edge1).not.toBeNull();
    expect(edge2).not.toBeNull();
    if (!edge1 || !edge2) return;

    await click(findButtonExact(edge1, "原因"));
    expect(onChange).toHaveBeenLastCalledWith({
      mode: "relation",
      labels: { e1: "原因" },
    });
    await click(findButtonExact(edge2, "結果"));
    expect(onChange).toHaveBeenLastCalledWith({
      mode: "relation",
      labels: { e1: "原因", e2: "結果" },
    });
    expect(findButtonExact(edge1, "原因").getAttribute("aria-pressed")).toBe("true");
    expect(findButtonExact(edge2, "結果").getAttribute("aria-pressed")).toBe("true");
    expect(findButtonExact(edge2, "原因").getAttribute("aria-pressed")).toBe("false");
  });

  it("value が親から変わったら表示が合う", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ObjectiveQuestion
          quiz={choiceQuiz}
          value={{ mode: "choice", optionId: "o1" }}
          onChange={() => {}}
        />,
      );
    });
    expect(findButton(container, "表面的なテーマ").getAttribute("aria-pressed")).toBe(
      "true",
    );
    await act(async () => {
      root.render(
        <ObjectiveQuestion
          quiz={choiceQuiz}
          value={{ mode: "choice", optionId: "o2" }}
          onChange={() => {}}
        />,
      );
    });
    expect(findButton(container, "表面的なテーマ").getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(findButton(container, "本質的な主張").getAttribute("aria-pressed")).toBe(
      "true",
    );
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

describe("ObjectiveFeedback", () => {
  it("choice: 正誤・正しい答え・理由・全誤答理由・essayTip・スキル・背景・次回を順に表示する", () => {
    const nextDueAt = "2026-12-25T00:00:00.000Z";
    const html = renderToStaticMarkup(
      <ObjectiveFeedback
        quiz={choiceQuiz}
        correct={false}
        correctAnswer="本質的な主張"
        nextDueAt={nextDueAt}
      />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("不正解");
    expect(html).not.toContain(">正解<");
    expect(html).toContain("正しい答え");
    expect(html).toContain("本質的な主張");
    expect(html).toContain(choiceQuiz.explanation.correct);
    expect(html).toContain("表面的なテーマにとどまっている。");
    expect(html).toContain("本文に根拠がない。");
    expect(html).toContain(choiceQuiz.explanation.essayTip);
    expect(html).toContain(skillLabel(skillForFormat(choiceQuiz.format)));
    expect(html).toContain(choiceQuiz.explanation.background);
    expect(html).toContain("一般知識");
    expect(html).toContain("次回");
    expect(html).toContain(new Date(nextDueAt).toLocaleString("ja-JP"));

    // 表示順: 正誤 → 正しい答え → なぜ → 他の選択肢 → essayTip → 背景 → 次回
    const order = [
      "不正解",
      "正しい答え",
      choiceQuiz.explanation.correct,
      "表面的なテーマにとどまっている。",
      "本文に根拠がない。",
      choiceQuiz.explanation.essayTip,
      choiceQuiz.explanation.background,
      "次回",
    ];
    const indexes = order.map((text) => html.indexOf(text));
    expect(indexes.every((i) => i >= 0)).toBe(true);
    expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);
  });

  it("正解表示と非choiceのpitfallsを表示する", () => {
    const html = renderToStaticMarkup(
      <ObjectiveFeedback
        quiz={orderQuiz}
        correct={true}
        correctAnswer="項目A → 項目B → 項目C"
        nextDueAt="2026-12-27T00:00:00.000Z"
      />,
    );
    expect(html).toContain("正解");
    expect(html).not.toContain("不正解");
    expect(html).toContain("項目A → 項目B → 項目C");
    expect(html).toContain("結果を原因と取り違えない。");
    expect(html).toContain("途中の段階を飛ばさない。");
    expect(html).toContain(orderQuiz.explanation.essayTip);
    expect(html).toContain(
      skillLabel(skillForFormat(orderQuiz.format)),
    );
    expect(html).toContain(orderQuiz.explanation.background);
  });

  it("personalFeedbackを渡すと見出し・診断・押さえる区別・次の行動・小論文との接続を順に表示する", () => {
    const feedback: PersonalFeedback = {
      headline: "個別見出しテキスト",
      diagnosis: "個別診断テキスト",
      keyDistinction: "個別区別テキスト",
      nextAction: "個別行動テキスト",
      essayConnection: "個別小論文テキスト",
    };
    const html = renderToStaticMarkup(
      <ObjectiveFeedback
        quiz={choiceQuiz}
        correct={false}
        correctAnswer="本質的な主張"
        nextDueAt="2026-12-25T00:00:00.000Z"
        personalFeedback={feedback}
      />,
    );
    const order = [
      "あなた専用フィードバック",
      feedback.headline,
      "診断",
      feedback.diagnosis,
      "押さえる区別",
      feedback.keyDistinction,
      "次の行動",
      feedback.nextAction,
      "小論文との接続",
      feedback.essayConnection,
      "次回",
    ];
    const indexes = order.map((text) => html.indexOf(text));
    expect(indexes.every((i) => i >= 0)).toBe(true);
    expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);

    // 静的解説セクションの後・次回日時の前に表示する
    expect(html.indexOf("あなた専用フィードバック")).toBeGreaterThan(
      html.indexOf(choiceQuiz.explanation.background),
    );
    expect(html.indexOf(feedback.essayConnection)).toBeLessThan(
      html.indexOf("次回"),
    );
  });

  it("personalFeedbackLoading中は生成中メッセージを表示し、静的解説は残る", () => {
    const html = renderToStaticMarkup(
      <ObjectiveFeedback
        quiz={choiceQuiz}
        correct={false}
        correctAnswer="本質的な主張"
        nextDueAt="2026-12-25T00:00:00.000Z"
        personalFeedbackLoading={true}
      />,
    );
    expect(html).toContain("あなた専用フィードバック");
    expect(html).toContain("あなた専用フィードバックを生成中…");
    expect(html).toContain(choiceQuiz.explanation.correct);
    expect(html).not.toContain("診断");
  });

  it("personalFeedbackErrorがあるときは指定フォールバック文言を表示し、静的解説は残る", () => {
    const html = renderToStaticMarkup(
      <ObjectiveFeedback
        quiz={choiceQuiz}
        correct={false}
        correctAnswer="本質的な主張"
        nextDueAt="2026-12-25T00:00:00.000Z"
        personalFeedbackLoading={false}
        personalFeedbackError={OBJECTIVE_FEEDBACK_ERROR_FALLBACK}
      />,
    );
    expect(html).toContain("あなた専用フィードバック");
    expect(html).toContain(OBJECTIVE_FEEDBACK_ERROR_FALLBACK);
    expect(html).not.toContain("生成中");
    expect(html).toContain(choiceQuiz.explanation.correct);
    expect(html).toContain(choiceQuiz.explanation.essayTip);
  });

  it("personal系propsがすべて未指定・null/falseなら個別フィードバックセクションを表示しない", () => {
    const unspecified = renderToStaticMarkup(
      <ObjectiveFeedback
        quiz={choiceQuiz}
        correct={false}
        correctAnswer="本質的な主張"
        nextDueAt="2026-12-25T00:00:00.000Z"
      />,
    );
    expect(unspecified).not.toContain("あなた専用フィードバック");

    const explicitEmpty = renderToStaticMarkup(
      <ObjectiveFeedback
        quiz={choiceQuiz}
        correct={false}
        correctAnswer="本質的な主張"
        nextDueAt="2026-12-25T00:00:00.000Z"
        personalFeedback={null}
        personalFeedbackLoading={false}
        personalFeedbackError={null}
      />,
    );
    expect(explicitEmpty).not.toContain("あなた専用フィードバック");
  });
});
