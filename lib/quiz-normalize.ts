/**
 * AIが返す客観問題JSONの既知の表記揺れだけを正規化する（クライアント安全・純粋関数）。
 * 内容の補完や推測は行わず、意味が一意に決まる表現の変換だけを行う。
 * 不明なフィールドや不正な値はそのまま残し、厳密スキーマ検証で拒否させる。
 */
import { OBJECTIVE_QUIZ_FORMATS } from "./objective-quiz";

type UnknownRecord = Record<string, unknown>;

const OBJECTIVE_FORMAT_KEYS = new Set<string>(OBJECTIVE_QUIZ_FORMATS);

function isPlainObject(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function pickNonEmptyString(
  record: UnknownRecord,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = nonEmptyTrimmedString(record[key]);
    if (value !== null) return value;
  }
  return null;
}

const WRONG_CHOICE_ALIAS_KEYS = new Set([
  "optionId",
  "id",
  "option",
  "reason",
  "text",
  "why",
  "description",
]);

function normalizeWrongChoices(raw: unknown): unknown {
  if (Array.isArray(raw)) {
    let changed = false;
    const normalized = raw.map((entry) => {
      if (!isPlainObject(entry)) return entry;
      const optionId = pickNonEmptyString(entry, ["optionId", "id", "option"]);
      const reason = pickNonEmptyString(entry, ["reason", "text", "why", "description"]);
      if (optionId === null || reason === null) return entry;

      const unknownKeys = Object.keys(entry).filter(
        (key) => !WRONG_CHOICE_ALIAS_KEYS.has(key),
      );
      if (unknownKeys.length === 0) {
        const canonical =
          Object.keys(entry).length === 2 &&
          entry.optionId === optionId &&
          entry.reason === reason;
        if (canonical) return entry;
        changed = true;
        return { optionId, reason };
      }

      changed = true;
      const normalizedEntry: UnknownRecord = { optionId, reason };
      for (const key of unknownKeys) {
        normalizedEntry[key] = entry[key];
      }
      return normalizedEntry;
    });
    return changed ? normalized : raw;
  }

  if (isPlainObject(raw)) {
    const entries = Object.entries(raw);
    if (entries.every(([, value]) => typeof value === "string")) {
      return entries.map(([optionId, reason]) => ({
        optionId: optionId.trim(),
        reason: (reason as string).trim(),
      }));
    }
  }

  return raw;
}

function isPermutation(values: string[], ids: string[]): boolean {
  if (values.length !== ids.length) return false;
  const idSet = new Set(ids);
  const seen = new Set<string>();
  for (const value of values) {
    if (!idSet.has(value) || seen.has(value)) return false;
    seen.add(value);
  }
  return seen.size === ids.length;
}

function normalizeOrderAnswerOrder(question: UnknownRecord): unknown {
  const rawAnswerOrder = question.answerOrder;
  const rawItems = question.items;
  if (!Array.isArray(rawAnswerOrder) || !Array.isArray(rawItems)) {
    return rawAnswerOrder;
  }
  if (rawItems.length === 0) return rawAnswerOrder;

  const items: { id: string; text: string }[] = [];
  for (const rawItem of rawItems) {
    if (!isPlainObject(rawItem)) return rawAnswerOrder;
    const id = nonEmptyTrimmedString(rawItem.id);
    const text = nonEmptyTrimmedString(rawItem.text);
    if (id === null || text === null) return rawAnswerOrder;
    items.push({ id, text });
  }

  const ids = items.map((item) => item.id);
  if (new Set(ids).size !== ids.length) return rawAnswerOrder;

  const itemsById = new Map<string, number>();
  const indicesByText = new Map<string, number[]>();
  items.forEach((item, index) => {
    itemsById.set(item.id, index);
    const matches = indicesByText.get(item.text) ?? [];
    matches.push(index);
    indicesByText.set(item.text, matches);
  });
  const singleMatchId = (matched: Set<number>): string | null => {
    if (matched.size !== 1) return null;
    const index = matched.values().next().value;
    return index === undefined ? null : items[index].id;
  };

  if (rawAnswerOrder.every((entry) => typeof entry === "number")) {
    if (rawAnswerOrder.length !== items.length) return rawAnswerOrder;
    const numbers = rawAnswerOrder as number[];
    if (
      !numbers.every((n) => Number.isInteger(n)) ||
      new Set(numbers).size !== numbers.length
    ) {
      return rawAnswerOrder;
    }
    const mapIndices = (base: 0 | 1): string[] | null => {
      const mapped: string[] = [];
      for (const n of numbers) {
        const index = n - base;
        if (index < 0 || index >= items.length) return null;
        mapped.push(items[index].id);
      }
      return mapped;
    };
    const oneBased = mapIndices(1);
    if (oneBased !== null && isPermutation(oneBased, ids)) return oneBased;
    const zeroBased = mapIndices(0);
    if (zeroBased !== null && isPermutation(zeroBased, ids)) return zeroBased;
    return rawAnswerOrder;
  }

  const resolveEntry = (entry: unknown): string | null => {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (trimmed === "") return null;
      const matched = new Set<number>();
      const byId = itemsById.get(trimmed);
      if (byId !== undefined) matched.add(byId);
      for (const index of indicesByText.get(trimmed) ?? []) matched.add(index);
      return singleMatchId(matched);
    }
    if (isPlainObject(entry)) {
      const matched = new Set<number>();
      const idValue = nonEmptyTrimmedString(entry.id);
      if (idValue !== null) {
        const byId = itemsById.get(idValue);
        if (byId !== undefined) matched.add(byId);
      }
      const textValue = nonEmptyTrimmedString(entry.text);
      if (textValue !== null) {
        for (const index of indicesByText.get(textValue) ?? []) matched.add(index);
      }
      return singleMatchId(matched);
    }
    return null;
  };

  const mapped: string[] = [];
  for (const entry of rawAnswerOrder) {
    const id = resolveEntry(entry);
    if (id === null) return rawAnswerOrder;
    mapped.push(id);
  }
  if (!isPermutation(mapped, ids)) return rawAnswerOrder;
  const unchanged =
    mapped.length === rawAnswerOrder.length &&
    mapped.every((id, i) => rawAnswerOrder[i] === id);
  return unchanged ? rawAnswerOrder : mapped;
}

export function normalizeObjectiveQuestionInput(raw: unknown): unknown {
  if (!isPlainObject(raw)) return raw;
  let next: UnknownRecord | null = null;

  const ownFormat = typeof raw.format === "string" ? raw.format : undefined;
  if (
    Object.keys(raw).some(
      (key) => OBJECTIVE_FORMAT_KEYS.has(key) && key !== ownFormat,
    )
  ) {
    const cleaned: UnknownRecord = {};
    for (const [key, value] of Object.entries(raw)) {
      if (OBJECTIVE_FORMAT_KEYS.has(key) && key !== ownFormat) continue;
      cleaned[key] = value;
    }
    next = cleaned;
  }

  const explanation = raw.explanation;
  if (
    isPlainObject(explanation) &&
    Object.prototype.hasOwnProperty.call(explanation, "wrongChoices")
  ) {
    const normalizedWrong = normalizeWrongChoices(explanation.wrongChoices);
    if (normalizedWrong !== explanation.wrongChoices) {
      next = {
        ...(next ?? raw),
        explanation: { ...explanation, wrongChoices: normalizedWrong },
      };
    }
  }

  const current = next ?? raw;
  if (current.mode === "order") {
    const normalizedAnswerOrder = normalizeOrderAnswerOrder(current);
    if (normalizedAnswerOrder !== current.answerOrder) {
      next = { ...current, answerOrder: normalizedAnswerOrder };
    }
  }

  return next ?? raw;
}

export function normalizeObjectiveQuizSetInput(raw: unknown): unknown {
  if (!isPlainObject(raw) || !Array.isArray(raw.questions)) return raw;
  let changed = false;
  const questions = raw.questions.map((question) => {
    const normalized = normalizeObjectiveQuestionInput(question);
    if (normalized !== question) changed = true;
    return normalized;
  });
  if (!changed) return raw;
  return { ...raw, questions };
}
