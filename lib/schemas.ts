/**
 * 分析スキーマ検証（クライアント安全: zodのみ、fetch/envなし）。
 * OllamaのJSON出力を検証する。
 */
import { z } from "zod";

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
