/**
 * 概要分析のスキーマ検証（クライアント安全、依存なしの最小Zod互換API）。
 * OllamaのJSON出力を検証する。Task 5で Term/Quiz 等を追加する。
 */

export const PROVENANCE_VALUES = ["article", "general", "inferred"] as const;
export type Provenance = (typeof PROVENANCE_VALUES)[number];

export interface Overview {
  summary: string;
  points: string[];
  background: string;
  provenance: Provenance[];
}

export interface SafeParseOk<T> {
  success: true;
  data: T;
}
export interface SafeParseNg {
  success: false;
  error: { message: string };
}
export type SafeParseResult<T> = SafeParseOk<T> | SafeParseNg;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function parseOverview(value: unknown): Overview {
  if (typeof value !== "object" || value === null) {
    throw new Error("概要の形式が不正です");
  }
  const v = value as Record<string, unknown>;
  if (!isNonEmptyString(v.summary)) throw new Error("summaryが不正です");
  if (!Array.isArray(v.points) || v.points.length < 3 || v.points.length > 5) {
    throw new Error("pointsは3〜5件必要です");
  }
  for (const p of v.points) {
    if (!isNonEmptyString(p)) throw new Error("pointsが不正です");
  }
  if (!isNonEmptyString(v.background)) throw new Error("backgroundが不正です");
  if (!Array.isArray(v.provenance)) throw new Error("provenanceが不正です");
  for (const p of v.provenance) {
    if (p !== "article" && p !== "general" && p !== "inferred") {
      throw new Error("provenanceが不正です");
    }
  }
  if (v.provenance.length !== (v.points as unknown[]).length) {
    throw new Error("provenanceはpointsと同件数必要です");
  }
  return {
    summary: (v.summary as string).trim(),
    points: (v.points as string[]).map((p) => p.trim()),
    background: (v.background as string).trim(),
    provenance: v.provenance as Provenance[],
  };
}

export const OverviewSchema = {
  safeParse(value: unknown): SafeParseResult<Overview> {
    try {
      return { success: true, data: parseOverview(value) };
    } catch (e) {
      return {
        success: false,
        error: { message: e instanceof Error ? e.message : "概要の形式が不正です" },
      };
    }
  },
  parse(value: unknown): Overview {
    return parseOverview(value);
  },
};
