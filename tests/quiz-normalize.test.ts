import { describe, expect, it } from "vitest";
import {
  normalizeObjectiveQuestionInput,
  normalizeObjectiveQuizSetInput,
} from "../lib/quiz-normalize";
import { ObjectiveQuizSchema, ObjectiveQuizSetSchema } from "../lib/schemas";

type Draft = Record<string, any>;

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

const choiceQuestion = (format = "key_point"): Draft => ({
  mode: "choice",
  format,
  prompt: "筆者の最も伝えたい主張はどれか。",
  material: "本文の補足。",
  options: [
    { id: "o1", text: "表面的なテーマ" },
    { id: "o2", text: "筆者の本質的な主張" },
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
    background: "背景知識。",
  },
});

const orderQuestion = (): Draft => ({
  mode: "order",
  format: "cause_order",
  prompt: "原因から結果まで正しい順に並べよ。",
  items: [
    { id: "i1", text: "原因" },
    { id: "i2", text: "発生過程" },
    { id: "i3", text: "結果" },
  ],
  answerOrder: ["i1", "i2", "i3"],
  explanation: {
    correct: "原因→発生過程→結果の順である。",
    pitfalls: ["結果を原因と取り違えない。"],
    essayTip: "因果の順序を追う。",
    background: "背景知識。",
  },
});

const matchQuestion = (): Draft => ({
  mode: "match",
  format: "perspectives",
  prompt: "立場と当てはまる考え方を対応させよ。",
  lefts: [
    { id: "l1", text: "政府" },
    { id: "l2", text: "企業" },
    { id: "l3", text: "住民" },
  ],
  rights: [
    { id: "r1", text: "規制で安全を確保したい" },
    { id: "r2", text: "収益と評判の両立を図りたい" },
    { id: "r3", text: "生活環境への影響が心配だ" },
  ],
  answer: { l1: "r1", l2: "r2", l3: "r3" },
  explanation: {
    correct: "各立場の関心に沿って対応する。",
    essayTip: "立場ごとの利害を整理する。",
    background: "背景知識。",
  },
});

const dataReadingQuestion = (): Draft => ({
  mode: "choice",
  format: "data_reading",
  prompt: "資料から確実に言えることはどれか。",
  material: "売上は1000億円、前年比20%だった。",
  options: [
    { id: "o1", text: "売上は1000億円だった。" },
    { id: "o2", text: "前年比20%で増加した。" },
    { id: "o3", text: "来年も20%増加する。" },
  ],
  answerId: "o1",
  explanation: {
    correct: "資料に売上1000億円と記載されている。",
    wrongChoices: [
      { optionId: "o2", reason: "前年比20%は増加率ではなく別の比較である。" },
      { optionId: "o3", reason: "来年の予測は資料にない。" },
    ],
    essayTip: "資料の記述と推測を区別する。",
    background: "背景知識。",
  },
});

const classifyQuestion = (): Draft => ({
  mode: "classify",
  format: "fact_opinion_inference",
  prompt: "各文を事実・意見・推測に分類せよ。",
  groups: [
    { id: "fact", label: "事実" },
    { id: "opinion", label: "意見" },
    { id: "inference", label: "推測" },
  ],
  items: [
    { id: "c1", text: "売上は1000億円だった。" },
    { id: "c2", text: "この政策は妥当だ。" },
    { id: "c3", text: "来年は拡大するだろう。" },
  ],
  answer: { c1: "fact", c2: "opinion", c3: "fact" },
  explanation: {
    correct: "客観的記述・筆者の評価・将来の見通しを区別する。",
    pitfalls: ["意見と推測を混同しない。"],
    essayTip: "事実と意見を分ける。",
    background: "背景知識。",
  },
});

const normalSet = (): { questions: Draft[] } => ({
  questions: [
    choiceQuestion("key_point"),
    orderQuestion(),
    matchQuestion(),
    dataReadingQuestion(),
    choiceQuestion("solution_compare"),
  ],
});

describe("normalizeObjectiveQuestionInput wrongChoices", () => {
  it("optionId/textのwrongChoicesをoptionId/reasonへ正規化し、スキーマを通す", () => {
    const raw = choiceQuestion();
    raw.explanation.wrongChoices = [
      { optionId: "o1", text: "表面的なテーマにとどまっている。" },
      { optionId: "o3", text: "本文に根拠がない。" },
    ];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.explanation.wrongChoices).toEqual([
      { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ]);
    for (const entry of normalized.explanation.wrongChoices) {
      expect(Object.keys(entry).sort()).toEqual(["optionId", "reason"]);
    }
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("reasonがあればtextよりreasonを優先し、余分なtextを落とす", () => {
    const raw = choiceQuestion();
    raw.explanation.wrongChoices = [
      { optionId: "o1", reason: "正しい理由", text: "重複した説明" },
      { optionId: "o3", why: "whyの理由", description: "descriptionの説明" },
    ];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.explanation.wrongChoices).toEqual([
      { optionId: "o1", reason: "正しい理由" },
      { optionId: "o3", reason: "whyの理由" },
    ]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("optionId/id/optionの別名と前後空白を正規化する", () => {
    const raw = choiceQuestion();
    raw.explanation.wrongChoices = [
      { id: " o1 ", text: " 前後の空白 " },
      { option: "o3", description: "説明のみ" },
    ];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.explanation.wrongChoices).toEqual([
      { optionId: "o1", reason: "前後の空白" },
      { optionId: "o3", reason: "説明のみ" },
    ]);
  });

  it("既知の別名以外の未知キーは残して厳密スキーマで拒否させる", () => {
    const raw = choiceQuestion();
    raw.explanation.wrongChoices = [
      { optionId: "o1", text: "表面的なテーマにとどまっている。", unexpected: "x" },
      { optionId: "o3", reason: "本文に根拠がない。", unexpected: "y" },
    ];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.explanation.wrongChoices[0]).toMatchObject({
      optionId: "o1",
      reason: "表面的なテーマにとどまっている。",
      unexpected: "x",
    });
    expect(normalized.explanation.wrongChoices[1]).toMatchObject({
      optionId: "o3",
      reason: "本文に根拠がない。",
      unexpected: "y",
    });
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(false);
  });

  it("optionId→理由のオブジェクトマップを配列へ変換する", () => {
    const raw = choiceQuestion();
    raw.explanation.wrongChoices = {
      o1: "表面的なテーマにとどまっている。",
      o3: "本文に根拠がない。",
    };

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.explanation.wrongChoices).toEqual([
      { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("理由やIDを非空文字列として導出できないエントリはそのまま残して拒否させる", () => {
    const missingReason = choiceQuestion();
    missingReason.explanation.wrongChoices = [
      { optionId: "o1" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ];
    const n1 = normalizeObjectiveQuestionInput(missingReason) as Draft;
    expect(n1.explanation.wrongChoices[0]).toEqual({ optionId: "o1" });
    expect(ObjectiveQuizSchema.safeParse(n1).success).toBe(false);

    const nonStringMap = choiceQuestion();
    nonStringMap.explanation.wrongChoices = { o1: 123, o3: "理由" };
    const n2 = normalizeObjectiveQuestionInput(nonStringMap) as Draft;
    expect(n2.explanation.wrongChoices).toEqual({ o1: 123, o3: "理由" });
    expect(ObjectiveQuizSchema.safeParse(n2).success).toBe(false);

    const emptyReason = choiceQuestion();
    emptyReason.explanation.wrongChoices = [
      { optionId: "o1", text: "   " },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ];
    const n3 = normalizeObjectiveQuestionInput(emptyReason) as Draft;
    expect(n3.explanation.wrongChoices[0]).toEqual({ optionId: "o1", text: "   " });
    expect(ObjectiveQuizSchema.safeParse(n3).success).toBe(false);
  });
});

describe("normalizeObjectiveQuestionInput order answerOrder", () => {
  it("item本文のanswerOrderをitemIdへ変換し、順列として受け入れる", () => {
    const raw = orderQuestion();
    raw.answerOrder = ["結果", "原因", "発生過程"];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.answerOrder).toEqual(["i3", "i1", "i2"]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("id/textオブジェクトのanswerOrderをitemIdへ変換する", () => {
    const raw = orderQuestion();
    raw.answerOrder = [{ id: "i2" }, { text: "結果" }, { id: "i1" }];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.answerOrder).toEqual(["i2", "i3", "i1"]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("1始まりの数値インデックスをitemIdへ変換する", () => {
    const raw = orderQuestion();
    raw.answerOrder = [3, 1, 2];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.answerOrder).toEqual(["i3", "i1", "i2"]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("0始まりの数値インデックスをitemIdへ変換する", () => {
    const raw = orderQuestion();
    raw.answerOrder = [2, 0, 1];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.answerOrder).toEqual(["i3", "i1", "i2"]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("順列にならないanswerOrderは元のまま残して拒否させる", () => {
    const invalidOrders: unknown[][] = [
      ["i1", "i1", "i2"],
      ["i1", "i2"],
      ["i1", "i2", "i9"],
      ["原因", "原因", "結果"],
      ["原因", "結果"],
      [1, 1, 2],
      [1, 2, 3, 4],
      [4, 5, 6],
      [0, 0, 1],
      ["i1", 2, "i3"],
    ];
    for (const answerOrder of invalidOrders) {
      const raw = orderQuestion();
      raw.answerOrder = answerOrder;
      const normalized = normalizeObjectiveQuestionInput(raw) as Draft;
      expect(normalized.answerOrder).toEqual(answerOrder);
      expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(false);
    }
  });

  it("IDと本文が交差して一意に特定できない値は変換せず拒否させる", () => {
    const raw = orderQuestion();
    raw.items = [
      { id: "i1", text: "i2" },
      { id: "i2", text: "i3" },
      { id: "i3", text: "結果" },
    ];
    // 旧実装は "i2" をid、"i1"をid、"結果"を本文として ["i2","i1","i3"] に変換し
    // 誤った順序をpermutationとして受理していた。
    raw.answerOrder = ["i2", "i1", "結果"];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.answerOrder).toEqual(["i2", "i1", "結果"]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(false);
  });

  it("オブジェクトのidとtextが別itemを指す場合は変換せず拒否させる", () => {
    const raw = orderQuestion();
    raw.answerOrder = [{ id: "i1", text: "結果" }, "i2", "結果"];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.answerOrder).toEqual([
      { id: "i1", text: "結果" },
      "i2",
      "結果",
    ]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(false);
  });

  it("オブジェクトのidとtextが同一itemを指す場合は従来どおり変換する", () => {
    const raw = orderQuestion();
    raw.answerOrder = [
      { id: "i1", text: "原因" },
      { id: "i2", text: "発生過程" },
      { id: "i3", text: "結果" },
    ];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.answerOrder).toEqual(["i1", "i2", "i3"]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("重複するitem idや同じ本文のitemが曖昧な場合は変換しない", () => {
    const duplicateText = orderQuestion();
    duplicateText.items = [
      { id: "i1", text: "同じ" },
      { id: "i2", text: "同じ" },
      { id: "i3", text: "結果" },
    ];
    duplicateText.answerOrder = ["同じ", "結果", "同じ"];
    const n1 = normalizeObjectiveQuestionInput(duplicateText) as Draft;
    expect(n1.answerOrder).toEqual(["同じ", "結果", "同じ"]);
    expect(ObjectiveQuizSchema.safeParse(n1).success).toBe(false);

    const duplicateIds = orderQuestion();
    duplicateIds.items = [
      { id: "i1", text: "原因" },
      { id: "i1", text: "発生過程" },
      { id: "i3", text: "結果" },
    ];
    duplicateIds.answerOrder = [1, 2, 3];
    const n2 = normalizeObjectiveQuestionInput(duplicateIds) as Draft;
    expect(n2.answerOrder).toEqual([1, 2, 3]);
    expect(ObjectiveQuizSchema.safeParse(n2).success).toBe(false);
  });
});

describe("normalizeObjectiveQuizSetInput", () => {
  it("5問セット全体の既知の表記揺れを正規化し、ObjectiveQuizSetSchemaを通す", () => {
    const raw = normalSet();
    for (const q of raw.questions) {
      if (q.mode === "choice") {
        q.explanation.wrongChoices = q.explanation.wrongChoices.map((w: Draft) => ({
          optionId: w.optionId,
          text: w.reason,
        }));
      }
      if (q.mode === "order") {
        q.answerOrder = q.items.map((i: Draft) => i.text);
      }
    }

    const normalized = normalizeObjectiveQuizSetInput(raw);
    const parsed = ObjectiveQuizSetSchema.safeParse(normalized);

    expect(parsed.success).toBe(true);
    const data = normalized as { questions: Draft[] };
    expect(data.questions).toHaveLength(5);
    const keyPoint = data.questions.find((q) => q.format === "key_point")!;
    expect(keyPoint.explanation.wrongChoices).toEqual([
      { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ]);
    const order = data.questions.find((q) => q.mode === "order")!;
    expect(order.answerOrder).toEqual(["i1", "i2", "i3"]);
  });

  it("入力オブジェクトを変更しない", () => {
    const raw = normalSet();
    for (const q of raw.questions) {
      if (q.mode === "choice") {
        q.explanation.wrongChoices = q.explanation.wrongChoices.map((w: Draft) => ({
          optionId: w.optionId,
          text: w.reason,
        }));
      }
      if (q.mode === "order") {
        q.answerOrder = ["結果", "原因", "発生過程"];
      }
    }
    const snapshot = clone(raw);
    deepFreeze(raw);

    const normalized = normalizeObjectiveQuizSetInput(raw);

    expect(raw).toEqual(snapshot);
    expect(normalized).not.toBe(raw);
  });

  it("セットが不正な形ならそのまま返す", () => {
    expect(normalizeObjectiveQuizSetInput(null)).toBeNull();
    expect(normalizeObjectiveQuizSetInput([])).toEqual([]);
    const noQuestions = { extra: 1 };
    expect(normalizeObjectiveQuizSetInput(noQuestions)).toBe(noQuestions);
  });
});

describe("normalizeObjectiveQuestionInput classify and stray keys", () => {
  it("未使用groupがあっても全itemが有効に割り当てられていれば通る", () => {
    const raw = classifyQuestion();
    raw.answer = { c1: "fact", c2: "opinion", c3: "fact" };

    const normalized = normalizeObjectiveQuestionInput(raw);

    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("別形式名の余分なキーを落とし、入力を変更しない", () => {
    const raw = classifyQuestion();
    raw.solution_compare = "stray-value";
    const snapshot = clone(raw);
    deepFreeze(raw);

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized).not.toBe(raw);
    expect("solution_compare" in normalized).toBe(false);
    expect(raw).toEqual(snapshot);
    expect("solution_compare" in raw).toBe(true);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("任意の未知キーは落とさず厳密スキーマで拒否させる", () => {
    const raw = classifyQuestion();
    raw.unexpected = "x";

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.unexpected).toBe("x");
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(false);
  });

  it("自身のformatと同じ名前のキーは落とさない", () => {
    const raw = classifyQuestion();
    raw.fact_opinion_inference = "same-as-own-format";

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect(normalized.fact_opinion_inference).toBe("same-as-own-format");
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(false);
  });

  it("別形式名キーの除去とwrongChoicesのtext正規化を同時に行う", () => {
    const raw = choiceQuestion();
    raw.solution_compare = "stray";
    raw.explanation.wrongChoices = [
      { optionId: "o1", text: "表面的なテーマにとどまっている。" },
      { optionId: "o3", text: "本文に根拠がない。" },
    ];

    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;

    expect("solution_compare" in normalized).toBe(false);
    expect(normalized.explanation.wrongChoices).toEqual([
      { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
      { optionId: "o3", reason: "本文に根拠がない。" },
    ]);
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);
  });

  it("set正規化でもclassifyの未使用groupと別形式名キーを扱える", () => {
    const raw = normalSet();
    raw.questions[2] = classifyQuestion();
    raw.questions[2].solution_compare = "stray";
    for (const q of raw.questions) {
      if (q.mode === "choice") {
        q.explanation.wrongChoices = q.explanation.wrongChoices.map((w: Draft) => ({
          optionId: w.optionId,
          text: w.reason,
        }));
      }
    }
    raw.questions[1].answerOrder = ["結果", "原因", "発生過程"];

    const normalized = normalizeObjectiveQuizSetInput(raw) as { questions: Draft[] };
    const parsed = ObjectiveQuizSetSchema.safeParse(normalized);

    expect(parsed.success).toBe(true);
    expect("solution_compare" in normalized.questions[2]).toBe(false);
  });
});

describe("normalizeObjectiveQuestionInput unrelated drift still rejected", () => {
  it("選択肢数が不正なら正規化しても拒否する", () => {
    const raw = choiceQuestion();
    raw.options = [{ id: "o1", text: "唯一" }];
    raw.explanation.wrongChoices = [{ optionId: "o1", text: "理由" }];
    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(false);
  });

  it("questionやexplanationの未知キーは残して拒否する", () => {
    const questionExtra = choiceQuestion();
    questionExtra.unexpected = "x";
    questionExtra.explanation.wrongChoices = [
      { optionId: "o1", text: "理由" },
      { optionId: "o3", text: "理由2" },
    ];
    const n1 = normalizeObjectiveQuestionInput(questionExtra) as Draft;
    expect(n1.unexpected).toBe("x");
    expect(ObjectiveQuizSchema.safeParse(n1).success).toBe(false);

    const explanationExtra = choiceQuestion();
    explanationExtra.explanation.unexpected = "y";
    explanationExtra.explanation.wrongChoices = [
      { optionId: "o1", text: "理由" },
      { optionId: "o3", text: "理由2" },
    ];
    const n2 = normalizeObjectiveQuestionInput(explanationExtra) as Draft;
    expect(n2.explanation.unexpected).toBe("y");
    expect(ObjectiveQuizSchema.safeParse(n2).success).toBe(false);
  });

  it("answerIdがoptionsにない場合は正規化しても拒否する", () => {
    const raw = choiceQuestion();
    raw.answerId = "o9";
    raw.explanation.wrongChoices = [
      { optionId: "o1", text: "理由" },
      { optionId: "o3", text: "理由2" },
    ];
    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(false);
  });

  it("非choice問題にwrongChoicesを追加せず、与えられても拒否する", () => {
    const raw = orderQuestion();
    raw.answerOrder = ["結果", "原因", "発生過程"];
    const normalized = normalizeObjectiveQuestionInput(raw) as Draft;
    expect(normalized.explanation.wrongChoices).toBeUndefined();
    expect(ObjectiveQuizSchema.safeParse(normalized).success).toBe(true);

    const withWrong = orderQuestion();
    withWrong.answerOrder = ["結果", "原因", "発生過程"];
    withWrong.explanation.wrongChoices = [{ optionId: "i1", text: "理由" }];
    const n2 = normalizeObjectiveQuestionInput(withWrong) as Draft;
    expect(n2.explanation.wrongChoices).toEqual([
      { optionId: "i1", reason: "理由" },
    ]);
    expect(ObjectiveQuizSchema.safeParse(n2).success).toBe(false);
  });

  it("必須項目欠落や不正なorder itemsは正規化で救わない", () => {
    const missingPrompt = choiceQuestion();
    delete missingPrompt.prompt;
    missingPrompt.explanation.wrongChoices = [
      { optionId: "o1", text: "理由" },
      { optionId: "o3", text: "理由2" },
    ];
    expect(
      ObjectiveQuizSchema.safeParse(normalizeObjectiveQuestionInput(missingPrompt)).success,
    ).toBe(false);

    const badItems = orderQuestion();
    badItems.items = [{ id: "i1", text: "原因" }, { id: "i2" }];
    badItems.answerOrder = [1, 2];
    const n = normalizeObjectiveQuestionInput(badItems) as Draft;
    expect(n.answerOrder).toEqual([1, 2]);
    expect(ObjectiveQuizSchema.safeParse(n).success).toBe(false);
  });
});
