"use client";

import type { ReactNode } from "react";
import type {
  ObjectiveFeedback as PersonalFeedback,
  ObjectiveQuiz,
} from "../lib/schemas";
import {
  formatLabel,
  skillForFormat,
  skillLabel,
} from "../lib/objective-quiz";

export interface ObjectiveFeedbackProps {
  quiz: ObjectiveQuiz;
  correct: boolean;
  correctAnswer: string;
  nextDueAt: string;
  personalFeedback?: PersonalFeedback | null;
  personalFeedbackLoading?: boolean;
  personalFeedbackError?: string | null;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ja-JP");
  } catch {
    return iso;
  }
}

export default function ObjectiveFeedback({
  quiz,
  correct,
  correctAnswer,
  nextDueAt,
  personalFeedback,
  personalFeedbackLoading,
  personalFeedbackError,
}: ObjectiveFeedbackProps): ReactNode {
  const skill = skillForFormat(quiz.format);
  const explanation = quiz.explanation;
  const showPersonal =
    Boolean(personalFeedback) ||
    personalFeedbackLoading === true ||
    Boolean(personalFeedbackError);
  return (
    <div
      role="status"
      className="mt-2 rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800"
    >
      <p className="font-medium">{correct ? "正解" : "不正解"}</p>

      <section className="mt-2">
        <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">
          正しい答え
        </h3>
        <p className="break-words">{correctAnswer}</p>
      </section>

      <section className="mt-2">
        <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">
          なぜ
        </h3>
        <p className="break-words">{explanation.correct}</p>
      </section>

      {quiz.mode === "choice" ? (
        <section className="mt-2">
          <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">
            他の選択肢の理由
          </h3>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
            {quiz.explanation.wrongChoices.map((wrong) => {
              const optionText =
                quiz.options.find((option) => option.id === wrong.optionId)
                  ?.text ?? wrong.optionId;
              return (
                <li key={wrong.optionId} className="break-words">
                  {optionText}：{wrong.reason}
                </li>
              );
            })}
          </ul>
        </section>
      ) : quiz.explanation.pitfalls && quiz.explanation.pitfalls.length > 0 ? (
        <section className="mt-2">
          <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">
            間違いやすい点
          </h3>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
            {quiz.explanation.pitfalls.map((pitfall, index) => (
              <li key={index} className="break-words">
                {pitfall}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-2">
        <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">
          小論文で応用できる考え方
        </h3>
        <p className="break-words">{explanation.essayTip}</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          小論文スキル：{formatLabel(quiz.format)} → {skillLabel(skill)}
        </p>
      </section>

      <section className="mt-2">
        <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">
          関連する背景知識（一般知識）
        </h3>
        <p className="break-words">{explanation.background}</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          ※一般知識としての補足であり、記事の記載とは限りません。
        </p>
      </section>

      {showPersonal && (
        <section className="mt-2">
          <h3 className="text-xs font-bold text-slate-600 dark:text-slate-300">
            あなた専用フィードバック
          </h3>
          {personalFeedbackLoading ? (
            <p className="mt-1 break-words text-slate-500 dark:text-slate-400">
              あなた専用フィードバックを生成中…
            </p>
          ) : personalFeedbackError ? (
            <p className="mt-1 break-words text-slate-500 dark:text-slate-400">
              {personalFeedbackError}
            </p>
          ) : personalFeedback ? (
            <>
              <p className="mt-1 break-words font-medium">
                {personalFeedback.headline}
              </p>
              <div className="mt-1">
                <h4 className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  診断
                </h4>
                <p className="break-words">{personalFeedback.diagnosis}</p>
              </div>
              <div className="mt-1">
                <h4 className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  押さえる区別
                </h4>
                <p className="break-words">
                  {personalFeedback.keyDistinction}
                </p>
              </div>
              <div className="mt-1">
                <h4 className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  次の行動
                </h4>
                <p className="break-words">{personalFeedback.nextAction}</p>
              </div>
              <div className="mt-1">
                <h4 className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  小論文との接続
                </h4>
                <p className="break-words">
                  {personalFeedback.essayConnection}
                </p>
              </div>
            </>
          ) : null}
        </section>
      )}

      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        次回 {formatDate(nextDueAt)}
      </p>
    </div>
  );
}
