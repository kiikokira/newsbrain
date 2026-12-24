"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { ObjectiveQuiz } from "../lib/schemas";
import type {
  ObjectiveResponse,
} from "../lib/objective-grading";

export interface ObjectiveQuestionProps {
  quiz: ObjectiveQuiz;
  value: ObjectiveResponse | null;
  onChange: (value: ObjectiveResponse) => void;
  disabled?: boolean;
}

const itemButtonBase =
  "flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm disabled:opacity-50";
const selectedButtonClass =
  "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900";
const unselectedButtonClass =
  "border-slate-300 dark:border-slate-700";

export default function ObjectiveQuestion({
  quiz,
  value,
  onChange,
  disabled = false,
}: ObjectiveQuestionProps): ReactNode {
  const [selectedLeftId, setSelectedLeftId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedLeftId(null);
  }, [quiz.prompt]);

  let body: ReactNode;

  if (quiz.mode === "choice") {
    const selectedId =
      value?.mode === "choice" ? value.optionId : null;
    body = (
      <div
        role="group"
        aria-label="選択肢"
        className="flex flex-col gap-2"
      >
        {quiz.options.map((option, index) => {
          const selected = selectedId === option.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              onClick={() =>
                onChange({ mode: "choice", optionId: option.id })
              }
              className={`${itemButtonBase} ${
                selected ? selectedButtonClass : unselectedButtonClass
              }`}
            >
              <span
                aria-hidden="true"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs"
              >
                {selected ? "✓" : index + 1}
              </span>
              <span className="min-w-0 flex-1 break-words">{option.text}</span>
            </button>
          );
        })}
      </div>
    );
  } else if (quiz.mode === "order") {
    const order = value?.mode === "order" ? value.order : [];
    body = (
      <div className="flex flex-col gap-2">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          正しい順に項目をタップしてください。選択済みを再タップすると取り消せます。
        </p>
        <div
          role="group"
          aria-label="並べ替え項目"
          className="flex flex-col gap-2"
        >
          {quiz.items.map((item) => {
            const position = order.indexOf(item.id);
            const selected = position >= 0;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => {
                  const nextOrder = selected
                    ? order.filter((id) => id !== item.id)
                    : [...order, item.id];
                  onChange({ mode: "order", order: nextOrder });
                }}
                className={`${itemButtonBase} ${
                  selected ? selectedButtonClass : unselectedButtonClass
                }`}
              >
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs"
                >
                  {selected ? position + 1 : "○"}
                </span>
                <span className="min-w-0 flex-1 break-words">{item.text}</span>
                {selected && (
                  <span aria-hidden="true" className="shrink-0">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  } else if (quiz.mode === "classify") {
    const assignments =
      value?.mode === "classify" ? value.assignments : {};
    body = (
      <div className="flex flex-col gap-3">
        {quiz.items.map((item) => {
          const current = assignments[item.id];
          return (
            <div
              key={item.id}
              role="group"
              aria-label={item.text}
              className="rounded-lg border border-slate-200 p-2 dark:border-slate-700"
            >
              <p className="mb-2 break-words text-sm font-medium">{item.text}</p>
              <div className="flex flex-wrap gap-2">
                {quiz.groups.map((group) => {
                  const selected = current === group.id;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      aria-pressed={selected}
                      disabled={disabled}
                      onClick={() =>
                        onChange({
                          mode: "classify",
                          assignments: {
                            ...assignments,
                            [item.id]: group.id,
                          },
                        })
                      }
                      className={`min-h-11 rounded-lg border px-3 py-2 text-sm disabled:opacity-50 ${
                        selected ? selectedButtonClass : unselectedButtonClass
                      }`}
                    >
                      {group.label}
                      {selected && (
                        <span aria-hidden="true" className="ml-1">
                          ✓
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  } else if (quiz.mode === "match") {
    const pairs = value?.mode === "match" ? value.pairs : {};
    const pairedRightId = selectedLeftId
      ? pairs[selectedLeftId]
      : undefined;
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          左を選び、対応する右をタップしてください。
        </p>
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
            左（立場など）
          </p>
          {quiz.lefts.map((left) => {
            const selected = selectedLeftId === left.id;
            const pairedRight = pairs[left.id];
            const pairedText = pairedRight
              ? quiz.rights.find((right) => right.id === pairedRight)?.text
              : undefined;
            return (
              <button
                key={left.id}
                type="button"
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => setSelectedLeftId(left.id)}
                className={`${itemButtonBase} ${
                  selected ? selectedButtonClass : unselectedButtonClass
                }`}
              >
                <span className="min-w-0 flex-1 break-words">
                  {left.text}
                  {pairedText && (
                    <span className="mt-0.5 block text-xs opacity-80">
                      → {pairedText}
                    </span>
                  )}
                </span>
                {selected && (
                  <span aria-hidden="true" className="shrink-0">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
            右（対応する考え方など）
          </p>
          {quiz.rights.map((right) => {
            const owner = Object.keys(pairs).find(
              (leftId) => pairs[leftId] === right.id,
            );
            const usedBySelected =
              selectedLeftId !== null &&
              pairs[selectedLeftId] === right.id;
            const isDisabled =
              disabled || selectedLeftId === null || usedBySelected;
            const selected = usedBySelected;
            return (
              <button
                key={right.id}
                type="button"
                aria-pressed={selected}
                disabled={isDisabled}
                onClick={() => {
                  if (selectedLeftId === null) return;
                  if (pairs[selectedLeftId] === right.id) return;
                  const nextPairs: Record<string, string> = { ...pairs };
                  for (const leftId of Object.keys(nextPairs)) {
                    if (nextPairs[leftId] === right.id) {
                      delete nextPairs[leftId];
                    }
                  }
                  nextPairs[selectedLeftId] = right.id;
                  onChange({ mode: "match", pairs: nextPairs });
                }}
                className={`${itemButtonBase} ${
                  selected ? selectedButtonClass : unselectedButtonClass
                }`}
              >
                <span className="min-w-0 flex-1 break-words">
                  {right.text}
                  {owner && owner !== selectedLeftId && (
                    <span className="mt-0.5 block text-xs opacity-80">
                      （割当済み）
                    </span>
                  )}
                </span>
                {selected && (
                  <span aria-hidden="true" className="shrink-0">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  } else {
    const labels = value?.mode === "relation" ? value.labels : {};
    const nodeText = new Map(
      quiz.nodes.map((node) => [node.id, node.text] as const),
    );
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {quiz.nodes.map((node) => (
            <span
              key={node.id}
              className="rounded-full border border-slate-300 px-3 py-1 text-sm dark:border-slate-700"
            >
              {node.text}
            </span>
          ))}
        </div>
        {quiz.edges.map((edge) => {
          const fromText = nodeText.get(edge.from) ?? edge.from;
          const toText = nodeText.get(edge.to) ?? edge.to;
          const label = `${fromText} → ${toText}`;
          const current = labels[edge.id];
          return (
            <div
              key={edge.id}
              role="group"
              aria-label={label}
              className="rounded-lg border border-slate-200 p-2 dark:border-slate-700"
            >
              <p className="mb-2 break-words text-sm font-medium">{label}</p>
              <div className="flex flex-wrap gap-2">
                {edge.options.map((option) => {
                  const selected = current === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={selected}
                      disabled={disabled}
                      onClick={() =>
                        onChange({
                          mode: "relation",
                          labels: { ...labels, [edge.id]: option },
                        })
                      }
                      className={`min-h-11 rounded-lg border px-3 py-2 text-sm disabled:opacity-50 ${
                        selected ? selectedButtonClass : unselectedButtonClass
                      }`}
                    >
                      {option}
                      {selected && (
                        <span aria-hidden="true" className="ml-1">
                          ✓
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {quiz.material && (
        <p className="rounded-lg bg-slate-50 p-2 text-sm break-words dark:bg-slate-800">
          {quiz.material}
        </p>
      )}
      {body}
    </div>
  );
}
