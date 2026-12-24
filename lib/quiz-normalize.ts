/**
 * AIが返す客観問題JSONの既知の表記揺れだけを正規化する（クライアント安全・純粋関数）。
 * 内容の補完や推測は行わず、意味が一意に決まる表現の変換だけを行う。
 * 不明なフィールドや不正な値はそのまま残し、厳密スキーマ検証で拒否させる。
 */

type UnknownRecord = Record<string, unknown>;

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

function normalizeWrongChoices(raw: unknown): unknown {
  if (Array.isArray(raw)) {
    let changed = false;
    const normalized = raw.map((entry) => {
      if (!isPlainObject(entry)) return entry;
      const optionId = pickNonEmptyString(entry, ["optionId", "id", "option"]);
      const reason = pickNonEmptyString(entry, ["reason", "text", "why", "description"]);
      if (optionId === null || reason === null) return entry;
      const canonical =
        Object.keys(entry).length === 2 &&
        entry.optionId === optionId &&
        entry.reason === reason;
      if (canonical) return entry;
      changed = true;
      return { optionId, reason };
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
  const idSet = new Set(ids);

  const textToIds = new Map<string, string[]>();
  for (const item of items) {
    const matches = textToIds.get(item.text) ?? [];
    matches.push(item.id);
    textToIds.set(item.text, matches);
  }
  const matchText = (text: string): string | null => {
    const matches = textToIds.get(text);
    return matches !== undefined && matches.length === 1 ? matches[0] : null;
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
      if (idSet.has(trimmed)) return trimmed;
      return matchText(trimmed);
    }
    if (isPlainObject(entry)) {
      const id = nonEmptyTrimmedString(entry.id);
      if (id !== null && idSet.has(id)) return id;
      const text = nonEmptyTrimmedString(entry.text);
      if (text !== null) return matchText(text);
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

  const explanation = raw.explanation;
  if (
    isPlainObject(explanation) &&
    Object.prototype.hasOwnProperty.call(explanation, "wrongChoices")
  ) {
    const normalizedWrong = normalizeWrongChoices(explanation.wrongChoices);
    if (normalizedWrong !== explanation.wrongChoices) {
      next = {
        ...raw,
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
