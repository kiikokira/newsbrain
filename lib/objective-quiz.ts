/**
 * Objective問題の形式・操作モード・小論文スキルの純粋メタデータ（クライアント安全）。
 * 表示名・形式からスキルの導出をここへ集約する。
 */

export const OBJECTIVE_QUIZ_FORMATS = [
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
] as const;
export type ObjectiveQuizFormat = (typeof OBJECTIVE_QUIZ_FORMATS)[number];

export const OBJECTIVE_QUIZ_MODES = [
  "choice",
  "order",
  "classify",
  "match",
  "relation",
] as const;
export type ObjectiveQuizMode = (typeof OBJECTIVE_QUIZ_MODES)[number];

export const ESSAY_SKILLS = [
  "reading",
  "structure",
  "multi",
  "logic",
  "data",
  "solution",
] as const;
export type EssaySkill = (typeof ESSAY_SKILLS)[number];

export const FORMAT_TO_SKILL: Record<ObjectiveQuizFormat, EssaySkill> = {
  key_point: "reading",
  cause_order: "structure",
  root_cause: "structure",
  perspectives: "multi",
  data_reading: "data",
  claim_evidence: "logic",
  solution_compare: "solution",
  relation_sort: "logic",
  summary_accuracy: "reading",
  fact_opinion_inference: "logic",
};

export function skillForFormat(format: ObjectiveQuizFormat): EssaySkill {
  return FORMAT_TO_SKILL[format];
}

export const OBJECTIVE_FORMAT_LABELS: Record<ObjectiveQuizFormat, string> = {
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
};

export const ESSAY_SKILL_LABELS: Record<EssaySkill, string> = {
  reading: "課題文の読解力",
  structure: "問題の構造分析",
  multi: "多面的な考察",
  logic: "論理的な文章構成",
  data: "資料読解力",
  solution: "政策提案・問題解決力",
};

export function formatLabel(format: string): string {
  return OBJECTIVE_FORMAT_LABELS[format as ObjectiveQuizFormat] ?? format;
}

export function skillLabel(skill: string): string {
  return ESSAY_SKILL_LABELS[skill as EssaySkill] ?? skill;
}
