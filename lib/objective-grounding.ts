/**
 * data_reading の数値グラウンディング（クライアント安全な純粋関数）。
 * 記事入力ソースにない数値を問題・解説が創作していないかを検査する。
 * 単位・％・割・漢数字・万億の換算はせず、抽出した数値トークンを値として比較する。
 */
import type { ObjectiveQuiz } from "./schemas";

const NUMBER_PATTERN = /(?<![\d.])\d+(?:\.\d+)?(?![\d.])/g;

/** NFKC正規化後に数字と数字の間の桁区切りカンマだけを除く。 */
function normalizeForNumbers(text: string): string {
  return text.normalize("NFKC").replace(/(?<=\d),(?=\d)/g, "");
}

function extractNumbers(text: string): string[] {
  const normalized = normalizeForNumbers(text);
  return Array.from(normalized.matchAll(NUMBER_PATTERN), (m) => m[0]);
}

/** 先頭ゼロ・末尾ゼロを除去して数値としての表記ゆれを揃える。 */
function canonicalNumber(token: string): string {
  const [intPart, fracPart] = token.split(".");
  const normalizedInt = intPart.replace(/^0+(?=\d)/, "");
  if (fracPart === undefined) return normalizedInt;
  const normalizedFrac = fracPart.replace(/0+$/, "");
  return normalizedFrac.length > 0
    ? `${normalizedInt}.${normalizedFrac}`
    : normalizedInt;
}

function inspectedTexts(quiz: ObjectiveQuiz): string[] {
  const texts: string[] = [quiz.prompt];
  if (quiz.material) texts.push(quiz.material);
  const explanation = quiz.explanation as {
    correct: string;
    wrongChoices?: { optionId: string; reason: string }[];
    pitfalls?: string[];
  };
  texts.push(explanation.correct);
  if (quiz.mode === "choice") {
    texts.push(...quiz.options.map((option) => option.text));
  }
  if (explanation.wrongChoices) {
    texts.push(...explanation.wrongChoices.map((choice) => choice.reason));
  }
  if (explanation.pitfalls) {
    texts.push(...explanation.pitfalls);
  }
  return texts;
}

/**
 * data_reading に含まれるソース不一致の数値トークンを返す。
 * background・essayTip は一般背景知識を含み得るため対象外。
 * data_reading 以外の形式は常に空配列を返す。
 */
export function ungroundedNumbers(quiz: ObjectiveQuiz, source: string): string[] {
  if (quiz.format !== "data_reading") return [];
  const sourceValues = new Set(
    extractNumbers(source).map((token) => canonicalNumber(token)),
  );
  const seen = new Set<string>();
  const ungrounded: string[] = [];
  for (const text of inspectedTexts(quiz)) {
    for (const token of extractNumbers(text)) {
      if (sourceValues.has(canonicalNumber(token))) continue;
      if (seen.has(token)) continue;
      seen.add(token);
      ungrounded.push(token);
    }
  }
  return ungrounded;
}
