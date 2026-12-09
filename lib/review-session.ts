/** 1問ずつ復習セッションの純粋ロジック（期限到来分のみ・不変更新）。 */

export interface ReviewSession {
  order: string[];
  firstIndex: number;
  second: string[];
  secondIndex: number;
  answered: string[];
  skipped: string[];
}

/** due===true のみ順序維持で抽出する。 */
export function buildDueIds(
  queue: Array<{ id: string; due: boolean }>,
): string[] {
  return queue.filter((q) => q.due === true).map((q) => q.id);
}

/** セッション初期化。 */
export function initSession(dueIds: string[]): ReviewSession {
  return {
    order: [...dueIds],
    firstIndex: 0,
    second: [],
    secondIndex: 0,
    answered: [],
    skipped: [],
  };
}

/** 現在の問題ID。1周目優先、なければ2周目、なければ null。 */
export function getCurrentId(session: ReviewSession): string | null {
  if (session.firstIndex < session.order.length) {
    return session.order[session.firstIndex];
  }
  if (session.secondIndex < session.second.length) {
    return session.second[session.secondIndex];
  }
  return null;
}

/** 回答後の進行。一致時のみ answered に追加して前に進む。 */
export function advanceAfterAnswer(
  session: ReviewSession,
  id: string,
): ReviewSession {
  if (id !== getCurrentId(session)) {
    return {
      order: [...session.order],
      firstIndex: session.firstIndex,
      second: [...session.second],
      secondIndex: session.secondIndex,
      answered: [...session.answered],
      skipped: [...session.skipped],
    };
  }
  if (session.firstIndex < session.order.length) {
    const firstIndex = session.firstIndex + 1;
    const second =
      firstIndex === session.order.length
        ? [...session.skipped]
        : [...session.second];
    return {
      order: [...session.order],
      firstIndex,
      second,
      secondIndex: session.secondIndex,
      answered: [...session.answered, id],
      skipped: [...session.skipped],
    };
  }
  return {
    order: [...session.order],
    firstIndex: session.firstIndex,
    second: [...session.second],
    secondIndex: session.secondIndex + 1,
    answered: [...session.answered, id],
    skipped: [...session.skipped],
  };
}

/** スキップ後の進行。1周目は skipped に積み、2周目は末尾に回す。 */
export function advanceAfterSkip(
  session: ReviewSession,
  id: string,
): ReviewSession {
  if (id !== getCurrentId(session)) {
    return {
      order: [...session.order],
      firstIndex: session.firstIndex,
      second: [...session.second],
      secondIndex: session.secondIndex,
      answered: [...session.answered],
      skipped: [...session.skipped],
    };
  }
  if (session.firstIndex < session.order.length) {
    const firstIndex = session.firstIndex + 1;
    const skipped = [...session.skipped, id];
    const second =
      firstIndex === session.order.length ? [...skipped] : [...session.second];
    return {
      order: [...session.order],
      firstIndex,
      second,
      secondIndex: session.secondIndex,
      answered: [...session.answered],
      skipped,
    };
  }
  const second = [
    ...session.second.slice(0, session.secondIndex),
    ...session.second.slice(session.secondIndex + 1),
    id,
  ];
  return {
    order: [...session.order],
    firstIndex: session.firstIndex,
    second,
    secondIndex: session.secondIndex,
    answered: [...session.answered],
    skipped: [...session.skipped],
  };
}

/** order が空または全ID回答済みで完了。 */
export function isSessionComplete(session: ReviewSession): boolean {
  if (session.order.length === 0) return true;
  return session.order.every((id) => session.answered.includes(id));
}

/** 進捗表示用。 */
export function getProgress(session: ReviewSession): {
  answered: number;
  total: number;
  current: number;
  skippedPending: number;
} {
  const total = session.order.length;
  return {
    answered: session.answered.length,
    total,
    current: total === 0 ? 0 : Math.min(session.answered.length + 1, total),
    skippedPending:
      session.firstIndex < session.order.length
        ? session.skipped.length
        : session.second.length - session.secondIndex,
  };
}
