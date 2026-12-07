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
