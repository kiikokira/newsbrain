/**
 * 分析スキーマ検証（クライアント安全: zodのみ、fetch/envなし）。
 * OllamaのJSON出力を検証する。
 */
import { z } from "zod";
import { skillForFormat } from "./objective-quiz";

export const PROVENANCE_VALUES = ["article", "general", "inferred"] as const;

const nonEmpty = z.string().trim().min(1);

const pointsWithProvenance = {
  points: z.array(nonEmpty).min(3).max(5),
  provenance: z.array(z.enum(PROVENANCE_VALUES)),
};

const sameLength = (v: { points: unknown[]; provenance: unknown[] }) =>
  v.provenance.length === v.points.length;

export const SummarySchema = z.object({
  summary: nonEmpty,
});

export const PointsSchema = z
  .object(pointsWithProvenance)
  .refine(sameLength, { message: "provenanceはpointsと同件数必要です" });

export const BackgroundSchema = z.object({
  background: nonEmpty,
});

export const OverviewSchema = z
  .object({
    summary: nonEmpty,
    ...pointsWithProvenance,
    background: nonEmpty,
  })
  .refine(sameLength, { message: "provenanceはpointsと同件数必要です" });

export type Overview = z.infer<typeof OverviewSchema>;
export type Provenance = Overview["provenance"][number];

/** 用語レベル3段階。切替時は当該用語のみ再生成する。 */
export const TERM_LEVELS = ["初級", "中級", "上級"] as const;
export type TermLevel = (typeof TERM_LEVELS)[number];

export const TermSchema = z.object({
  term: nonEmpty,
  level: z.enum(TERM_LEVELS),
  explanation: nonEmpty,
});
export type Term = z.infer<typeof TermSchema>;

/** 影響の5視点。記事と無関係の視点は省略する。 */
export const IMPACT_VIEWPOINTS = ["社会", "経済", "技術", "国際", "日本"] as const;
export type ImpactViewpoint = (typeof IMPACT_VIEWPOINTS)[number];

export const ImpactsSchema = z
  .object({
    impacts: z
      .array(
        z.object({
          viewpoint: z.enum(IMPACT_VIEWPOINTS),
          content: nonEmpty,
        }),
      )
      .min(1)
      .max(IMPACT_VIEWPOINTS.length),
  })
  .refine((v) => new Set(v.impacts.map((i) => i.viewpoint)).size === v.impacts.length, {
    message: "viewpointの重複は許可しません",
  });
export type Impacts = z.infer<typeof ImpactsSchema>;

/** 展望は事実と予測を分離する。 */
export const OutlookSchema = z.object({
  facts: z.array(nonEmpty).min(1),
  predictions: z.array(nonEmpty).min(1),
});
export type Outlook = z.infer<typeof OutlookSchema>;

/** 問題形式。各型1問以上が必須。 */
export const QUIZ_TYPES = ["choice", "truefalse", "short"] as const;export type QuizType = (typeof QUIZ_TYPES)[number];

const TRUEFALSE_MARKS = ["○", "×"] as const;

const QuizQuestionSchema = z
  .object({
    type: z.enum(QUIZ_TYPES),
    question: nonEmpty,
    choices: z.array(nonEmpty).optional(),
    answer: nonEmpty,
    explanation: nonEmpty,
  })
  .superRefine((v, ctx) => {
    if (v.type === "choice") {
      if (v.choices === undefined || v.choices.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "choice型はchoicesを2件以上必要とします",
        });
      } else if (!v.choices.includes(v.answer)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "choice型のanswerはchoicesのいずれかと一致させてください",
        });
      }
    }
    if (v.type === "truefalse") {
      if (!(TRUEFALSE_MARKS as readonly string[]).includes(v.answer)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "truefalse型のanswerは「○」か「×」にしてください",
        });
      }
      if (v.choices !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "truefalse型にchoicesは付けないでください",
        });
      }
    }
    if (v.type === "short" && v.choices !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "short型にchoicesは付けないでください",
      });
    }
  });

export const QuizSchema = z
  .object({
    questions: z.array(QuizQuestionSchema).min(QUIZ_TYPES.length),
  })
  .refine(
    (v) => QUIZ_TYPES.every((t) => v.questions.some((q) => q.type === t)),
    { message: "各型1問以上が必要です" },
  );
export type Quiz = z.infer<typeof QuizSchema>;

/** 小論文の問題種別3種（問題発見／多角分析／解決策提案）。 */
export const ESSAY_KINDS = ["discovery", "analysis", "proposal"] as const;
export type EssayKind = (typeof ESSAY_KINDS)[number];

/** 小論文の採点観点6種（本質把握／論理／多角視点／発想／具体性・根拠／解決策の質）。 */
export const ESSAY_AXES = [
  "essence",
  "logic",
  "multi",
  "originality",
  "evidence",
  "solution",
] as const;
export type EssayAxis = (typeof ESSAY_AXES)[number];

const QuizEssayQuestionSchema = z
  .object({
    kind: z.enum(ESSAY_KINDS),
    question: z.string().trim().min(1).max(300),
    axes: z.array(z.enum(ESSAY_AXES)).min(3).max(4),
    rubricHints: z.partialRecord(
      z.enum(ESSAY_AXES),
      z.string().trim().min(1).max(200),
    ),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.axes).size !== v.axes.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "axesの重複は許可しません",
      });
    }
    const hints = v.rubricHints as Partial<Record<EssayAxis, string>>;
    for (const axis of v.axes) {
      if (typeof hints[axis] !== "string") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `axesの各観点に対応するrubricHintsが必要です: ${axis}`,
        });
      }
    }
  });

/** 小論文3問（kind被り2件まで、axesは3〜4件・重複なし、hintsは観点別200字以内）。 */
export const QuizEssaySchema = z
  .object({
    questions: z.array(QuizEssayQuestionSchema).length(3),
  })
  .refine(
    (v) => {
      const counts = new Map<string, number>();
      for (const q of v.questions) {
        counts.set(q.kind, (counts.get(q.kind) ?? 0) + 1);
      }
      return [...counts.values()].every((c) => c <= 2);
    },
    { message: "同一kindは2件までです" },
  );
export type QuizEssay = z.infer<typeof QuizEssaySchema>;

/** 小論文採点ドラフト（Call1）の観点別素点。scoreは0〜4の整数。 */
const GradeEssayAxisScoreSchema = z.object({
  axis: z.enum(ESSAY_AXES),
  score: z.number().int().min(0).max(4),
  reason: z.string().trim().min(1).max(120),
  quote: z.string().trim().max(120).optional(),
});

/** 小論文採点ドラフト（Call1: 観点別0〜4＋捏造検査）。 */
export const GradeEssayDraftSchema = z.object({
  axisScores: z.array(GradeEssayAxisScoreSchema).min(1).max(ESSAY_AXES.length),
  hallucinationFlags: z.array(z.string().trim().min(1).max(200)).max(5),
  articleUse: z.enum(["あり", "なし"]),
});
export type GradeEssayDraft = z.infer<typeof GradeEssayDraftSchema>;

/** 小論文採点統合（Call2: 総合＋内訳＋6フィード＋信頼度／保留）。 */
export const GradeEssaySchema = z.object({
  axisScores: z.array(GradeEssayAxisScoreSchema).min(1).max(ESSAY_AXES.length),
  total: z.number().int().min(0),
  max: z.number().int().min(0),
  strengths: z.string().trim().min(1),
  improvements: z.string().trim().min(1),
  howToImprove: z.string().trim().min(1),
  deeper: z.string().trim().min(1),
  improvedExample: z.string().trim().min(1).max(600),
  confidence: z.enum(["high", "medium", "low"]),
  hold: z.boolean(),
  holdReason: z.string().trim().min(1).max(300).optional(),
});
export type GradeEssay = z.infer<typeof GradeEssaySchema>;

/** 知識の具体例（provenance必須: article=記事記載、general=AI背景知識、inferred=AI推測）。 */
const KnowledgeExampleSchema = z.object({
  text: z.string().trim().min(1).max(300),
  provenance: z.enum(PROVENANCE_VALUES),
});

/** 知識の解決策（merit-demerit付き）。 */
const KnowledgeSolutionSchema = z.object({
  text: z.string().trim().min(1).max(300),
  merits: z.string().trim().min(1).max(300),
  demerits: z.string().trim().min(1).max(300),
});

/**
 * 知識自動蓄積（knowledge-v1）の出力契約。
 * Task 6の `EssayKnowledgeEntry`（Dexie `essayKnowledge`／D1 `essay_knowledge`）と同型。
 * 事実と推測の分離は `examples[].provenance` と `factVsInference` の記述で担保する。
 */
export const KnowledgeSchema = z.object({
  themes: z.array(z.string().trim().min(1).max(200)).min(1).max(10),
  problems: z.array(z.string().trim().min(1).max(300)).min(1).max(10),
  causes: z.array(z.string().trim().min(1).max(300)).min(1).max(10),
  fields: z.array(z.string().trim().min(1).max(100)).min(1).max(10),
  examples: z.array(KnowledgeExampleSchema).min(1).max(10),
  solutions: z.array(KnowledgeSolutionSchema).min(1).max(10),
  transferable: z.array(z.string().trim().min(1).max(300)).min(1).max(10),
  factVsInference: z.string().trim().min(1).max(1000),
});
export type Knowledge = z.infer<typeof KnowledgeSchema>;

/** 関連の型6種（同一テーマ/因果/共通技術/社会影響/対立/歴史）。根拠文必須。 */
export const RELATION_TYPES = [
  "同一テーマ",
  "因果",
  "共通技術",
  "社会影響",
  "対立",
  "歴史",
] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export const RelationEdgeSchema = z.object({
  toId: nonEmpty,
  type: z.enum(RELATION_TYPES),
  reason: nonEmpty.max(500),
  score: z.number().min(0).max(1),
});
export type RelationEdge = z.infer<typeof RelationEdgeSchema>;

export const RelationsSchema = z.object({
  edges: z.array(RelationEdgeSchema).max(20),
});
export type Relations = z.infer<typeof RelationsSchema>;

/* --------------------------------------------------------------------------
 * Objective問題（短時間・操作式）のワイヤー契約。
 * 旧QuizSchema / QuizEssaySchema / GradeEssaySchemaは旧カード用にそのまま残す。
 * ------------------------------------------------------------------------ */

const objectiveId = z.string().trim().min(1).max(20);
const objectiveText = (max: number) => z.string().trim().min(1).max(max);

const ObjectiveItemSchema = z
  .object({
    id: objectiveId,
    text: objectiveText(70),
  })
  .strict();

const ObjectiveWrongChoiceSchema = z
  .object({
    optionId: objectiveId,
    reason: objectiveText(100),
  })
  .strict();

const ObjectivePitfallsSchema = z.array(objectiveText(100)).max(3);

const ObjectiveExplanationBaseShape = {
  correct: objectiveText(160),
  essayTip: objectiveText(120),
  background: objectiveText(160),
};

const ObjectiveChoiceExplanationSchema = z
  .object({
    ...ObjectiveExplanationBaseShape,
    wrongChoices: z.array(ObjectiveWrongChoiceSchema).min(1),
  })
  .strict();

const ObjectiveNonChoiceExplanationSchema = z
  .object({
    ...ObjectiveExplanationBaseShape,
    pitfalls: ObjectivePitfallsSchema.optional(),
  })
  .strict();

const CHOICE_FORMATS = [
  "key_point",
  "root_cause",
  "data_reading",
  "claim_evidence",
  "solution_compare",
  "summary_accuracy",
] as const;

const GROUP_IDS = ["fact", "opinion", "inference"] as const;
const GROUP_LABELS = {
  fact: "事実",
  opinion: "意見",
  inference: "推測",
} as const;

const ObjectiveGroupSchema = z
  .object({
    id: z.enum(GROUP_IDS),
    label: z.enum(["事実", "意見", "推測"]),
  })
  .strict();

const ObjectiveRelationEdgeSchema = z
  .object({
    id: objectiveId,
    from: objectiveId,
    to: objectiveId,
    options: z.array(objectiveText(70)).min(2).max(4),
    answer: objectiveText(70),
  })
  .strict();

const hasDuplicate = (values: string[]): boolean =>
  new Set(values).size !== values.length;

const hasOwn = (record: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

const ObjectiveChoiceQuizSchema = z
  .object({
    mode: z.literal("choice"),
    format: z.enum(CHOICE_FORMATS),
    prompt: objectiveText(160),
    material: objectiveText(300).optional(),
    options: z.array(ObjectiveItemSchema).min(2).max(4),
    answerId: objectiveId,
    explanation: ObjectiveChoiceExplanationSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    const optionIds = v.options.map((o) => o.id);
    if (hasDuplicate(optionIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "optionsのidは重複させないでください",
      });
    }
    if (!optionIds.includes(v.answerId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "answerIdはoptionsのいずれかと一致させてください",
      });
    }
    const expectedWrongIds = optionIds.filter((id) => id !== v.answerId);
    const wrongIds = v.explanation.wrongChoices.map((w) => w.optionId);
    if (
      hasDuplicate(wrongIds) ||
      wrongIds.length !== expectedWrongIds.length ||
      !expectedWrongIds.every((id) => wrongIds.includes(id))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "wrongChoicesは正解以外の全選択肢を1回ずつ含めてください",
      });
    }
  });

const ObjectiveOrderQuizSchema = z
  .object({
    mode: z.literal("order"),
    format: z.literal("cause_order"),
    prompt: objectiveText(160),
    material: objectiveText(300).optional(),
    items: z.array(ObjectiveItemSchema).min(3).max(5),
    answerOrder: z.array(objectiveId).min(3).max(5),
    explanation: ObjectiveNonChoiceExplanationSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    const itemIds = v.items.map((i) => i.id);
    if (hasDuplicate(itemIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "itemsのidは重複させないでください",
      });
    }
    const itemIdSet = new Set(itemIds);
    if (
      v.answerOrder.length !== itemIds.length ||
      hasDuplicate(v.answerOrder) ||
      !v.answerOrder.every((id) => itemIdSet.has(id))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "answerOrderは全itemIdの順列にしてください",
      });
    }
  });

const ObjectiveClassifyQuizSchema = z
  .object({
    mode: z.literal("classify"),
    format: z.literal("fact_opinion_inference"),
    prompt: objectiveText(160),
    material: objectiveText(300).optional(),
    groups: z.array(ObjectiveGroupSchema).length(3),
    items: z.array(ObjectiveItemSchema).min(3).max(6),
    answer: z.record(z.string(), z.enum(GROUP_IDS)),
    explanation: ObjectiveNonChoiceExplanationSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    const groupIds = v.groups.map((g) => g.id);
    if (hasDuplicate(groupIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "groupsは事実・意見・推測を1件ずつ含めてください",
      });
    }
    if (v.groups.some((g) => GROUP_LABELS[g.id] !== g.label)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "groupのlabelはidに対応する表示名と一致させてください",
      });
    }
    const itemIds = v.items.map((i) => i.id);
    if (hasDuplicate(itemIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "itemsのidは重複させないでください",
      });
    }
    const answerKeys = Object.keys(v.answer);
    if (
      hasDuplicate(itemIds) ||
      answerKeys.length !== itemIds.length ||
      !itemIds.every((id) => hasOwn(v.answer, id))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "answerは全itemIdを過不足なく割り当ててください",
      });
    }
  });

const ObjectiveMatchQuizSchema = z
  .object({
    mode: z.literal("match"),
    format: z.literal("perspectives"),
    prompt: objectiveText(160),
    material: objectiveText(300).optional(),
    lefts: z.array(ObjectiveItemSchema).min(3).max(4),
    rights: z.array(ObjectiveItemSchema).min(3).max(4),
    answer: z.record(z.string(), objectiveId),
    explanation: ObjectiveNonChoiceExplanationSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    const leftIds = v.lefts.map((l) => l.id);
    const rightIds = v.rights.map((r) => r.id);
    if (hasDuplicate(leftIds) || hasDuplicate(rightIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "leftsとrightsのidはそれぞれ重複させないでください",
      });
    }
    if (v.lefts.length !== v.rights.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "leftsとrightsは同数にしてください",
      });
    }
    const answerKeys = Object.keys(v.answer);
    const answerValues = Object.values(v.answer);
    const rightSet = new Set(rightIds);
    if (
      answerKeys.length !== leftIds.length ||
      !leftIds.every((id) => hasOwn(v.answer, id))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "answerは全leftIdを過不足なく含めてください",
      });
    }
    if (
      answerValues.length !== rightIds.length ||
      hasDuplicate(answerValues) ||
      !answerValues.every((id) => rightSet.has(id))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "answerは全rightIdへの全単射にしてください",
      });
    }
  });

const ObjectiveRelationQuizSchema = z
  .object({
    mode: z.literal("relation"),
    format: z.literal("relation_sort"),
    prompt: objectiveText(160),
    material: objectiveText(300).optional(),
    nodes: z.array(ObjectiveItemSchema).min(2).max(4),
    edges: z.array(ObjectiveRelationEdgeSchema).min(2).max(3),
    explanation: ObjectiveNonChoiceExplanationSchema,
  })
  .strict()
  .superRefine((v, ctx) => {
    const nodeIds = v.nodes.map((n) => n.id);
    if (hasDuplicate(nodeIds)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "nodesのidは重複させないでください",
      });
    }
    if (hasDuplicate(v.edges.map((e) => e.id))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "edgesのidは重複させないでください",
      });
    }
    const nodeIdSet = new Set(nodeIds);
    for (const edge of v.edges) {
      if (!nodeIdSet.has(edge.from) || !nodeIdSet.has(edge.to)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `edge ${edge.id} のfrom/toはnodesのidを参照してください`,
        });
      }
      if (edge.from === edge.to) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `edge ${edge.id} に自己ループは許可しません`,
        });
      }
      if (hasDuplicate(edge.options)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `edge ${edge.id} のoptionsは重複させないでください`,
        });
      }
      if (!edge.options.includes(edge.answer)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `edge ${edge.id} のanswerはoptionsのいずれかと一致させてください`,
        });
      }
    }
  });

/** Objective問題1問のワイヤー契約（modeで判別する5種のunion）。 */
export const ObjectiveQuizSchema = z.discriminatedUnion("mode", [
  ObjectiveChoiceQuizSchema,
  ObjectiveOrderQuizSchema,
  ObjectiveClassifyQuizSchema,
  ObjectiveMatchQuizSchema,
  ObjectiveRelationQuizSchema,
]);
export type ObjectiveQuiz = z.infer<typeof ObjectiveQuizSchema>;

/** 1記事5問の客観問題セット（5問・形式重複なし・スキル3種以上）。 */
export const ObjectiveQuizSetSchema = z
  .object({
    questions: z.array(ObjectiveQuizSchema).length(5),
  })
  .strict()
  .superRefine((v, ctx) => {
    const formats = v.questions.map((q) => q.format);
    if (hasDuplicate(formats)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "同じ問題セット内で形式を重複させないでください",
      });
    }
    const skills = new Set(v.questions.map((q) => skillForFormat(q.format)));
    if (skills.size < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "小論文スキルは3種類以上含めてください",
      });
    }
  });
export type ObjectiveQuizSet = z.infer<typeof ObjectiveQuizSetSchema>;

/* --------------------------------------------------------------------------
 * 多段検証（監査・修正）と個別フィードバックの契約。
 * ------------------------------------------------------------------------ */

const objectiveResponseRecord = z
  .record(objectiveId, objectiveId)
  .refine((record) => Object.keys(record).length <= 10, {
    message: "recordのキーは10件以内にしてください",
  });

const objectiveResponseChoiceSchema = z
  .object({
    mode: z.literal("choice"),
    optionId: objectiveId,
  })
  .strict();

const objectiveResponseOrderSchema = z
  .object({
    mode: z.literal("order"),
    order: z.array(objectiveId).max(10),
  })
  .strict();

const objectiveResponseClassifySchema = z
  .object({
    mode: z.literal("classify"),
    assignments: objectiveResponseRecord,
  })
  .strict();

const objectiveResponseMatchSchema = z
  .object({
    mode: z.literal("match"),
    pairs: objectiveResponseRecord,
  })
  .strict();

const objectiveResponseRelationSchema = z
  .object({
    mode: z.literal("relation"),
    labels: objectiveResponseRecord,
  })
  .strict();

/** 利用者の客観問題回答（modeで判別する5種のunion）。 */
export const ObjectiveResponseSchema = z.discriminatedUnion("mode", [
  objectiveResponseChoiceSchema,
  objectiveResponseOrderSchema,
  objectiveResponseClassifySchema,
  objectiveResponseMatchSchema,
  objectiveResponseRelationSchema,
]);
export type ObjectiveResponse = z.infer<typeof ObjectiveResponseSchema>;

export const QUIZ_AUDIT_SEVERITIES = ["critical", "minor"] as const;
export type QuizAuditSeverity = (typeof QUIZ_AUDIT_SEVERITIES)[number];

export const QUIZ_AUDIT_CODES = [
  "wrong_answer",
  "ambiguous",
  "multiple_correct",
  "ungrounded",
  "explanation_mismatch",
  "quality",
  "other",
] as const;
export type QuizAuditCode = (typeof QUIZ_AUDIT_CODES)[number];

export const QuizAuditIssueSchema = z
  .object({
    questionIndex: z.number().int().min(0).max(4),
    severity: z.enum(QUIZ_AUDIT_SEVERITIES),
    code: z.enum(QUIZ_AUDIT_CODES),
    reason: z.string().trim().min(1).max(200),
  })
  .strict();
export type QuizAuditIssue = z.infer<typeof QuizAuditIssueSchema>;

/** 監査結果。criticalが1件以上ある場合のみapproved=falseを許可する。 */
export const QuizAuditResultSchema = z
  .object({
    approved: z.boolean(),
    issues: z.array(QuizAuditIssueSchema).max(20),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasCritical = value.issues.some((issue) => issue.severity === "critical");
    if (value.approved !== !hasCritical) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "approvedはcriticalの有無と整合させてください",
      });
    }
  });
export type QuizAuditResult = z.infer<typeof QuizAuditResultSchema>;

/** 回答ごとの個別フィードバック（厳格な5フィールド）。 */
export const ObjectiveFeedbackSchema = z
  .object({
    headline: z.string().trim().min(1).max(60),
    diagnosis: z.string().trim().min(1).max(240),
    keyDistinction: z.string().trim().min(1).max(160),
    nextAction: z.string().trim().min(1).max(160),
    essayConnection: z.string().trim().min(1).max(160),
  })
  .strict();
export type ObjectiveFeedback = z.infer<typeof ObjectiveFeedbackSchema>;
