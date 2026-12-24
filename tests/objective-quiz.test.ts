import { describe, expect, it } from "vitest";
import {
  ESSAY_SKILL_LABELS,
  ESSAY_SKILLS,
  FORMAT_TO_SKILL,
  OBJECTIVE_FORMAT_LABELS,
  OBJECTIVE_QUIZ_FORMATS,
  OBJECTIVE_QUIZ_MODES,
  formatLabel,
  skillForFormat,
  skillLabel,
} from "../lib/objective-quiz";
import type { ObjectiveQuiz } from "../lib/schemas";
import { ObjectiveQuizSchema, ObjectiveQuizSetSchema } from "../lib/schemas";
import { ungroundedNumbers } from "../lib/objective-grounding";

type Draft = Record<string, any>;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const choiceQuestion = (format = "key_point"): Draft => ({
  mode: "choice",
  format,
  prompt: "筆者の最も伝えたい主張はどれか。",
  material: "本文の補足",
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

const dataReadingQuestion = (): Draft => ({
  mode: "choice",
  format: "data_reading",
  prompt: "資料から確実に言えることはどれか。",
  material: "売上は１，０００億円、前年比20%だった。",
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
  answer: { c1: "fact", c2: "opinion", c3: "inference" },
  explanation: {
    correct: "客観的記述・筆者の評価・将来の見通しを区別する。",
    pitfalls: ["意見と推測を混同しない。"],
    essayTip: "事実と意見を分ける。",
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

const relationQuestion = (): Draft => ({
  mode: "relation",
  format: "relation_sort",
  prompt: "関係図の各矢印に当てはまるラベルを選べ。",
  nodes: [
    { id: "n1", text: "二酸化炭素の増加" },
    { id: "n2", text: "気温上昇" },
    { id: "n3", text: "異常気象の増加" },
  ],
  edges: [
    {
      id: "e1",
      from: "n1",
      to: "n2",
      options: ["原因", "結果", "対立"],
      answer: "原因",
    },
    {
      id: "e2",
      from: "n2",
      to: "n3",
      options: ["原因", "結果", "対立"],
      answer: "原因",
    },
  ],
  explanation: {
    correct: "二酸化炭素の増加が気温上昇を引き起こし、異常気象を増やす。",
    pitfalls: ["矢印の向きを確認する。"],
    essayTip: "因果の連鎖を図で表す。",
    background: "背景知識。",
  },
});

const normalSet = () => ({
  questions: [
    choiceQuestion("key_point"),
    orderQuestion(),
    matchQuestion(),
    dataReadingQuestion(),
    choiceQuestion("solution_compare"),
  ],
});

const allModesSet = () => ({
  questions: [
    choiceQuestion("key_point"),
    orderQuestion(),
    classifyQuestion(),
    matchQuestion(),
    relationQuestion(),
  ],
});

describe("objective quiz metadata", () => {
  it("10形式・5モード・6スキルを設計順で公開する", () => {
    expect([...OBJECTIVE_QUIZ_FORMATS]).toEqual([
      "key_point",
      "cause_order",
      "root_cause",
      "perspectives",
      "data_reading",
      "claim_evidence",
      "solution_compare",
      "relation_sort",
      "summary_accuracy",
      "fact_opinion_inference",
    ]);
    expect([...OBJECTIVE_QUIZ_MODES]).toEqual([
      "choice",
      "order",
      "classify",
      "match",
      "relation",
    ]);
    expect([...ESSAY_SKILLS]).toEqual([
      "reading",
      "structure",
      "multi",
      "logic",
      "data",
      "solution",
    ]);
  });

  it("全形式を対応スキルへ写像する", () => {
    const expected: Record<string, string> = {
      key_point: "reading",
      summary_accuracy: "reading",
      cause_order: "structure",
      root_cause: "structure",
      perspectives: "multi",
      data_reading: "data",
      claim_evidence: "logic",
      fact_opinion_inference: "logic",
      relation_sort: "logic",
      solution_compare: "solution",
    };
    for (const format of OBJECTIVE_QUIZ_FORMATS) {
      expect(FORMAT_TO_SKILL[format]).toBe(expected[format]);
      expect(skillForFormat(format)).toBe(expected[format]);
    }
  });

  it("形式ラベルとスキルラベルを設計書どおり表示する", () => {
    expect(OBJECTIVE_FORMAT_LABELS).toEqual({
      key_point: "重要論点の把握",
      cause_order: "原因・結果の分析",
      root_cause: "問題の本質の発見",
      perspectives: "多角的な視点",
      data_reading: "資料・データの読み取り",
      claim_evidence: "根拠と主張の関係",
      solution_compare: "解決策の比較",
      relation_sort: "知識・情報の関係整理",
      summary_accuracy: "要約の正確性",
      fact_opinion_inference: "事実・意見・推測の区別",
    });
    expect(ESSAY_SKILL_LABELS).toEqual({
      reading: "課題文の読解力",
      structure: "問題の構造分析",
      multi: "多面的な考察",
      logic: "論理的な文章構成",
      data: "資料読解力",
      solution: "政策提案・問題解決力",
    });
    for (const format of OBJECTIVE_QUIZ_FORMATS) {
      expect(formatLabel(format)).toBe(OBJECTIVE_FORMAT_LABELS[format]);
    }
    for (const skill of ESSAY_SKILLS) {
      expect(skillLabel(skill)).toBe(ESSAY_SKILL_LABELS[skill]);
    }
  });
});

describe("objective quiz schema", () => {
  it("正常な5問fixtureと5種すべてのmodeが通る", () => {
    expect(ObjectiveQuizSetSchema.safeParse(normalSet()).success).toBe(true);
    expect(ObjectiveQuizSetSchema.safeParse(allModesSet()).success).toBe(true);
    const allModes = [
      choiceQuestion(),
      orderQuestion(),
      classifyQuestion(),
      matchQuestion(),
      relationQuestion(),
    ];
    for (const q of allModes) {
      expect(ObjectiveQuizSchema.safeParse(q).success).toBe(true);
    }
  });

  it("choiceの件数・answerId・wrongChoices・pitfalls違反を拒否する", () => {
    const oneOption = choiceQuestion();
    oneOption.options = [oneOption.options[0]];
    oneOption.answerId = "o1";
    oneOption.explanation.wrongChoices = [];

    const fiveOptions = choiceQuestion();
    fiveOptions.options.push(
      { id: "o4", text: "四番目の選択肢" },
      { id: "o5", text: "五番目の選択肢" },
    );
    fiveOptions.explanation.wrongChoices.push(
      { optionId: "o4", reason: "不適切。" },
      { optionId: "o5", reason: "不適切。" },
    );

    const missingAnswerId = choiceQuestion();
    missingAnswerId.answerId = "o9";

    const missingWrongChoice = choiceQuestion();
    missingWrongChoice.explanation.wrongChoices =
      missingWrongChoice.explanation.wrongChoices.filter(
        (w: Draft) => w.optionId !== "o3",
      );

    const extraWrongChoice = choiceQuestion();
    extraWrongChoice.explanation.wrongChoices.push({
      optionId: "o9",
      reason: "存在しない選択肢。",
    });

    const duplicateWrongChoice = choiceQuestion();
    duplicateWrongChoice.explanation.wrongChoices.push({
      optionId: "o1",
      reason: "重複。",
    });

    const choicePitfalls = choiceQuestion();
    choicePitfalls.explanation.pitfalls = ["choiceでは禁止。"];

    for (const q of [
      oneOption,
      fiveOptions,
      missingAnswerId,
      missingWrongChoice,
      extraWrongChoice,
      duplicateWrongChoice,
      choicePitfalls,
    ]) {
      expect(ObjectiveQuizSchema.safeParse(q).success).toBe(false);
    }
  });

  it("非choiceのwrongChoicesを拒否する", () => {
    const bases = [orderQuestion, classifyQuestion, matchQuestion, relationQuestion];
    for (const make of bases) {
      const q = make();
      q.explanation.wrongChoices = [{ optionId: "x", reason: "禁止。" }];
      expect(ObjectiveQuizSchema.safeParse(q).success).toBe(false);
    }
  });

  it("orderの重複・欠落・未知IDの順列を拒否する", () => {
    const duplicate = orderQuestion();
    duplicate.answerOrder = ["i1", "i1", "i2"];
    const missing = orderQuestion();
    missing.answerOrder = ["i1", "i2"];
    const unknown = orderQuestion();
    unknown.answerOrder = ["i1", "i2", "iX"];
    for (const q of [duplicate, missing, unknown]) {
      expect(ObjectiveQuizSchema.safeParse(q).success).toBe(false);
    }
  });

  it("classifyの未割当・未知group・label不一致を拒否し、未使用groupを許可する", () => {
    const unassigned = classifyQuestion();
    delete unassigned.answer.c3;

    const unknownGroup = classifyQuestion();
    unknownGroup.answer.c3 = "unknown";

    const labelMismatch = classifyQuestion();
    labelMismatch.groups[0].label = "意見";

    const extraAssignment = classifyQuestion();
    extraAssignment.answer.c4 = "fact";

    for (const q of [unassigned, unknownGroup, labelMismatch, extraAssignment]) {
      expect(ObjectiveQuizSchema.safeParse(q).success).toBe(false);
    }

    const unusedGroup = classifyQuestion();
    unusedGroup.answer = { c1: "fact", c2: "opinion", c3: "fact" };
    expect(ObjectiveQuizSchema.safeParse(unusedGroup).success).toBe(true);

    const singleGroup = classifyQuestion();
    singleGroup.answer = { c1: "fact", c2: "fact", c3: "fact" };
    expect(ObjectiveQuizSchema.safeParse(singleGroup).success).toBe(true);
  });

  it("matchの非全単射を拒否する", () => {
    const duplicateRight = matchQuestion();
    duplicateRight.answer.l3 = duplicateRight.answer.l1;

    const missingLeft = matchQuestion();
    delete missingLeft.answer.l3;

    const unknownRight = matchQuestion();
    unknownRight.answer.l3 = "rX";

    for (const q of [duplicateRight, missingLeft, unknownRight]) {
      expect(ObjectiveQuizSchema.safeParse(q).success).toBe(false);
    }
  });

  it("relationの未知node・自己ループ・options外answerを拒否する", () => {
    const unknownNode = relationQuestion();
    unknownNode.edges[0].from = "nX";

    const selfLoop = relationQuestion();
    selfLoop.edges[0].from = "n1";
    selfLoop.edges[0].to = "n1";

    const answerOutsideOptions = relationQuestion();
    answerOutsideOptions.edges[0].answer = "その他";

    for (const q of [unknownNode, selfLoop, answerOutsideOptions]) {
      expect(ObjectiveQuizSchema.safeParse(q).success).toBe(false);
    }
  });

  it("文字数・ID長の上限超過と空白のみのテキストを拒否する", () => {
    const overLimit: Draft[] = [];
    const push = (make: () => Draft, mutate: (q: Draft) => void) => {
      const q = make();
      mutate(q);
      overLimit.push(q);
    };
    push(choiceQuestion, (q) => { q.prompt = "あ".repeat(161); });
    push(choiceQuestion, (q) => { q.material = "あ".repeat(301); });
    push(choiceQuestion, (q) => { q.options[0].text = "あ".repeat(71); });
    push(choiceQuestion, (q) => { q.options[0].id = "x".repeat(21); });
    push(choiceQuestion, (q) => { q.explanation.correct = "あ".repeat(161); });
    push(choiceQuestion, (q) => { q.explanation.wrongChoices[0].reason = "あ".repeat(101); });
    push(choiceQuestion, (q) => { q.explanation.essayTip = "あ".repeat(121); });
    push(choiceQuestion, (q) => { q.explanation.background = "あ".repeat(161); });
    push(choiceQuestion, (q) => { q.prompt = "   "; });
    push(orderQuestion, (q) => { q.items[0].text = "あ".repeat(71); });
    push(orderQuestion, (q) => { q.explanation.pitfalls[0] = "あ".repeat(101); });
    push(orderQuestion, (q) => { q.explanation.pitfalls = ["a", "b", "c", "d"]; });

    for (const q of overLimit) {
      expect(ObjectiveQuizSchema.safeParse(q).success).toBe(false);
    }
  });

  it("ObjectiveQuizSetSchemaが5問・形式重複・スキル3種未満を拒否する", () => {
    const four = normalSet();
    four.questions = four.questions.slice(0, 4);

    const six = normalSet();
    six.questions.push(choiceQuestion("claim_evidence"));

    const duplicateFormat = clone(normalSet());
    duplicateFormat.questions[4] = choiceQuestion("key_point");

    const twoSkills = {
      questions: [
        choiceQuestion("key_point"),
        choiceQuestion("summary_accuracy"),
        choiceQuestion("claim_evidence"),
        classifyQuestion(),
        relationQuestion(),
      ],
    };

    for (const set of [four, six, duplicateFormat, twoSkills]) {
      expect(ObjectiveQuizSetSchema.safeParse(set).success).toBe(false);
    }

    const threeSkills = {
      questions: [
        choiceQuestion("key_point"),
        choiceQuestion("summary_accuracy"),
        orderQuestion(),
        matchQuestion(),
        choiceQuestion("root_cause"),
      ],
    };
    expect(ObjectiveQuizSetSchema.safeParse(threeSkills).success).toBe(true);
  });
});

describe("numeric grounding", () => {
  const cleanDataQuiz = (): Draft => {
    const q = dataReadingQuestion();
    q.material = "資料。";
    q.options = [
      { id: "o1", text: "選択肢一" },
      { id: "o2", text: "選択肢二" },
      { id: "o3", text: "選択肢三" },
    ];
    q.answerId = "o2";
    q.explanation = {
      correct: "本文どおり。",
      wrongChoices: [
        { optionId: "o1", reason: "不適切。" },
        { optionId: "o3", reason: "不適切。" },
      ],
      essayTip: "コツ。",
      background: "背景。",
    };
    return q;
  };

  it("NFKC・カンマ・小数正規化でソースと数値一致する", () => {
    const source = "売上は１，０００億円、前年比20%";

    const plain = cleanDataQuiz();
    plain.prompt = "売上は1000億円だった。";
    expect(ungroundedNumbers(plain as ObjectiveQuiz, source)).toEqual([]);

    const decimal = cleanDataQuiz();
    decimal.prompt = "売上は1,000.0億円だった。";
    expect(ungroundedNumbers(decimal as ObjectiveQuiz, source)).toEqual([]);

    const percent = cleanDataQuiz();
    percent.prompt = "前年比20%だった。";
    expect(ungroundedNumbers(percent as ObjectiveQuiz, source)).toEqual([]);
  });

  it("部分一致・値違いの数値を不一致として返す", () => {
    const partial = cleanDataQuiz();
    partial.prompt = "利用者は20人だった。";
    expect(ungroundedNumbers(partial as ObjectiveQuiz, "2024年に開始")).toEqual(["20"]);

    const different = cleanDataQuiz();
    different.prompt = "円周率は3.14である。";
    expect(ungroundedNumbers(different as ObjectiveQuiz, "3.1倍")).toEqual(["3.14"]);
  });

  it("backgroundとessayTipの数値は無視する", () => {
    const q = cleanDataQuiz();
    q.prompt = "2024年の出来事である。";
    q.explanation.background = "2050年には倍増する見込み。";
    q.explanation.essayTip = "99%の受験生が誤る。";
    expect(ungroundedNumbers(q as ObjectiveQuiz, "2024年に開始")).toEqual([]);
  });

  it("非data_readingは常に空配列を返す", () => {
    const q = choiceQuestion("key_point");
    q.prompt = "記事にない999という数値。";
    expect(ungroundedNumbers(q as ObjectiveQuiz, "2024年に開始")).toEqual([]);
  });

  it("data_readingの検査対象フィールドすべてを検査する", () => {
    const fields: Array<[string, (q: Draft) => void]> = [
      ["prompt", (q) => { q.prompt = "999件だった。"; }],
      ["material", (q) => { q.material = "999件だった。"; }],
      ["options", (q) => { q.options[0].text = "999件だった。"; }],
      ["correct", (q) => { q.explanation.correct = "999件だった。"; }],
      ["wrongChoices", (q) => { q.explanation.wrongChoices[0].reason = "999件だった。"; }],
      ["pitfalls", (q) => { q.explanation.pitfalls = ["999件だった。"]; }],
    ];
    for (const [field, mutate] of fields) {
      const q = cleanDataQuiz();
      mutate(q);
      expect(ungroundedNumbers(q as ObjectiveQuiz, "2024年に開始"), field).toEqual(["999"]);
    }
  });
});
