/**
 * Objective問題の純粋採点（クライアント安全・AI呼び出しなし）。
 * 5モードすべてで完全一致のみを正解とし、表示用の正解文字列を返す。
 */
import type { ObjectiveQuiz } from "./schemas";

export type ObjectiveResponse =
  | { mode: "choice"; optionId: string }
  | { mode: "order"; order: string[] }
  | { mode: "classify"; assignments: Record<string, string> }
  | { mode: "match"; pairs: Record<string, string> }
  | { mode: "relation"; labels: Record<string, string> };

const isObjectKey = (record: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

function sameArray(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameRecord(
  a: Record<string, string>,
  b: Record<string, string>,
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return bKeys.every((key) => isObjectKey(a, key) && a[key] === b[key]);
}

function hasExactKeys(
  record: Record<string, unknown>,
  expectedKeys: string[],
): boolean {
  if (Object.keys(record).length !== expectedKeys.length) return false;
  return expectedKeys.every((key) => isObjectKey(record, key));
}

/** 正解を結果表示用の文字列にする。 */
export function formatCorrectAnswer(quiz: ObjectiveQuiz): string {
  switch (quiz.mode) {
    case "choice": {
      const answer = quiz.options.find((option) => option.id === quiz.answerId);
      return answer?.text ?? quiz.answerId;
    }
    case "order": {
      const texts = new Map(quiz.items.map((item) => [item.id, item.text]));
      return quiz.answerOrder
        .map((id) => texts.get(id) ?? id)
        .join(" → ");
    }
    case "classify": {
      const labels = new Map(quiz.groups.map((group) => [group.id, group.label]));
      return quiz.items
        .map((item) => {
          const groupId = quiz.answer[item.id];
          return `${item.text}：${labels.get(groupId) ?? groupId}`;
        })
        .join(" / ");
    }
    case "match": {
      const rights = new Map(quiz.rights.map((right) => [right.id, right.text]));
      return quiz.lefts
        .map((left) => {
          const rightId = quiz.answer[left.id];
          return `${left.text}：${rights.get(rightId) ?? rightId}`;
        })
        .join(" / ");
    }
    case "relation": {
      const nodes = new Map(quiz.nodes.map((node) => [node.id, node.text]));
      return quiz.edges
        .map(
          (edge) =>
            `${nodes.get(edge.from) ?? edge.from} → ${nodes.get(edge.to) ?? edge.to}：${edge.answer}`,
        )
        .join(" / ");
    }
  }
}

/** 利用者の回答を結果表示用の文字列にする。未回答・モード不一致は空文字。 */
export function formatObjectiveResponse(
  quiz: ObjectiveQuiz,
  response: ObjectiveResponse | null | undefined,
): string {
  if (!response || response.mode !== quiz.mode) return "";
  switch (quiz.mode) {
    case "choice": {
      if (response.mode !== "choice") return "";
      const option = quiz.options.find((item) => item.id === response.optionId);
      return option?.text ?? response.optionId;
    }
    case "order": {
      if (response.mode !== "order") return "";
      const items = new Map(quiz.items.map((item) => [item.id, item.text]));
      return response.order.map((id) => items.get(id) ?? id).join(" → ");
    }
    case "classify": {
      if (response.mode !== "classify") return "";
      const labels = new Map<string, string>(
        quiz.groups.map((group) => [group.id, group.label]),
      );
      return quiz.items
        .flatMap((item) => {
          const groupId = response.assignments[item.id];
          if (groupId === undefined) return [];
          return [`${item.text}：${labels.get(groupId) ?? groupId}`];
        })
        .join(" / ");
    }
    case "match": {
      if (response.mode !== "match") return "";
      const rights = new Map(quiz.rights.map((right) => [right.id, right.text]));
      return quiz.lefts
        .flatMap((left) => {
          const rightId = response.pairs[left.id];
          if (rightId === undefined) return [];
          return [`${left.text}：${rights.get(rightId) ?? rightId}`];
        })
        .join(" / ");
    }
    case "relation": {
      if (response.mode !== "relation") return "";
      const nodes = new Map(quiz.nodes.map((node) => [node.id, node.text]));
      return quiz.edges
        .flatMap((edge) => {
          const label = response.labels[edge.id];
          if (label === undefined) return [];
          return [
            `${nodes.get(edge.from) ?? edge.from} → ${nodes.get(edge.to) ?? edge.to}：${label}`,
          ];
        })
        .join(" / ");
    }
  }
}

/** 回答を完全一致で採点し、正誤と表示用の正解を返す。 */
export function gradeObjectiveAnswer(
  quiz: ObjectiveQuiz,
  response: ObjectiveResponse | null | undefined,
): { correct: boolean; correctAnswer: string } {
  const correctAnswer = formatCorrectAnswer(quiz);
  if (!response || response.mode !== quiz.mode) {
    return { correct: false, correctAnswer };
  }
  let correct = false;
  switch (quiz.mode) {
    case "choice":
      correct =
        response.mode === "choice" && response.optionId === quiz.answerId;
      break;
    case "order":
      correct =
        response.mode === "order" &&
        sameArray(response.order, quiz.answerOrder);
      break;
    case "classify":
      correct =
        response.mode === "classify" &&
        sameRecord(response.assignments, quiz.answer);
      break;
    case "match":
      correct =
        response.mode === "match" && sameRecord(response.pairs, quiz.answer);
      break;
    case "relation": {
      if (response.mode !== "relation") break;
      const expected: Record<string, string> = {};
      for (const edge of quiz.edges) expected[edge.id] = edge.answer;
      correct = sameRecord(response.labels, expected);
      break;
    }
  }
  return { correct, correctAnswer };
}

/** 全項目が埋まり、有効なIDのみで構成されているかを返す。 */
export function isObjectiveResponseComplete(
  quiz: ObjectiveQuiz,
  response: ObjectiveResponse | null | undefined,
): boolean {
  if (!response || response.mode !== quiz.mode) return false;
  switch (quiz.mode) {
    case "choice":
      return (
        response.mode === "choice" &&
        quiz.options.some((option) => option.id === response.optionId)
      );
    case "order": {
      if (response.mode !== "order") return false;
      const itemIds = quiz.items.map((item) => item.id);
      if (response.order.length !== itemIds.length) return false;
      const validIds = new Set(itemIds);
      const seen = new Set<string>();
      for (const id of response.order) {
        if (!validIds.has(id) || seen.has(id)) return false;
        seen.add(id);
      }
      return true;
    }
    case "classify": {
      if (response.mode !== "classify") return false;
      const itemIds = quiz.items.map((item) => item.id);
      if (!hasExactKeys(response.assignments, itemIds)) return false;
      const groupIds = new Set<string>(quiz.groups.map((group) => group.id));
      return itemIds.every((id) => groupIds.has(response.assignments[id]));
    }
    case "match": {
      if (response.mode !== "match") return false;
      const leftIds = quiz.lefts.map((left) => left.id);
      if (!hasExactKeys(response.pairs, leftIds)) return false;
      const rightIds = new Set(quiz.rights.map((right) => right.id));
      const usedRights = new Set<string>();
      for (const leftId of leftIds) {
        const rightId = response.pairs[leftId];
        if (!rightIds.has(rightId) || usedRights.has(rightId)) return false;
        usedRights.add(rightId);
      }
      return true;
    }
    case "relation": {
      if (response.mode !== "relation") return false;
      const edgeIds = quiz.edges.map((edge) => edge.id);
      if (!hasExactKeys(response.labels, edgeIds)) return false;
      return quiz.edges.every((edge) =>
        edge.options.includes(response.labels[edge.id]),
      );
    }
  }
}
