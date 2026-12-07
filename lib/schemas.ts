/**
 * 分析スキーマ検証（クライアント安全: zodのみ、fetch/envなし）。
 * OllamaのJSON出力を検証する。Task 5で Term/Quiz 等を同ファイルに追加する。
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
