"use client";

/**
 * 概要分析フック。ブラウザからOllamaを直接呼ばず、
 * 必ずNext.jsサーバー（`/api/analyze/overview`）経由で取得する。
 * AI同時実行1（busy中は新規受付しない）、段階進捗、キャンセル対応。
 * 同一ハッシュ＋同一モデルは再推論せずクライアントキャッシュを表示し、
 * analyzeAndSaveで分析→保存（公開日/分析日/保存日時を分離）を一括する。
 */
import { useCallback, useRef, useState } from "react";
import type { ObjectiveQuizSet, Overview } from "../lib/schemas";
import { ObjectiveQuizSetSchema } from "../lib/schemas";
import { skillForFormat } from "../lib/objective-quiz";
import { formatCorrectAnswer } from "../lib/objective-grading";
import { QUIZ_SOURCE_LIMIT, buildQuizSourceText } from "../lib/quiz-source";
import { db, type EdgeEntry, type LearnEvent, type QuizEntry } from "../lib/db";
import { CANDIDATE_THRESHOLD } from "../lib/graph";
import { buildExcerpts, dedupeKey } from "../lib/cache";
import { isHierarchicalInput } from "../lib/chunk";
import { saveArticle } from "../lib/repo/articles";

export { QUIZ_SOURCE_LIMIT, buildQuizSourceText };

export type AnalyzeStage = "要約" | "束ね" | "要点" | "背景" | "問題" | "完了";

export interface AnalyzeProgress {
  stage: AnalyzeStage;
  done: number;
  total: number;
}

export interface AnalyzeState {
  data: Overview | null;
  fromCache: boolean;
  error: string | null;
  /** 問題生成だけ失敗したときの文言。記事自体は保存済み（errorとは分離）。 */
  quizError: string | null;
  busy: boolean;
  progress: AnalyzeProgress;
  /** 保存済みなら記事ID（再表示用）。保存前はnull。 */
  articleId: string | null;
  /** 分析が終わった日時（ISO）。保存前はnull。 */
  analyzedAt: string | null;
}

export interface AnalyzeAndSaveInput {
  text: string;
  title?: string;
  site?: string;
  url?: string;
  publishedAt?: string | null;
  totalChars?: number;
  model?: string;
  category?: string;
}

export interface AnalyzeAndSaveResult {
  articleId: string;
  fromCache: boolean;
  analyzedAt: string;
  quizCount: number;
}

function makeEdgeId(fromId: string, toId: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.floor(Math.random() * 1e9).toString(36);
  return `edge-${Date.now()}-${rand}-${fromId.slice(0, 4)}-${toId.slice(0, 4)}`;
}

interface ProposedEdgeRaw {
  toId: unknown;
  type: unknown;
  reason: unknown;
  score: unknown;
}

/**
 * 保存直後の関連提案をfire-and-forgetで投げる。失敗は無視し、
 * 保存フローは壊さない（マップ画面で再試行できる）。
 */
function proposeRelationsFireAndForget(
  newId: string,
  overview: Overview,
): void {
  void (async () => {
    try {
      const others = (await db.articles.toArray()).filter(
        (a) => a.id !== newId,
      );
      if (others.length === 0) return;
      const candidates = others.slice(0, 20).map((a) => ({
        id: a.id,
        title: a.title,
        summary: (a.summary ?? "").slice(0, 400),
        category: a.category,
      }));
      const text = [
        overview.summary,
        ...overview.points,
        overview.background,
      ]
        .join("\n\n")
        .slice(0, 8000);
      if (text.trim() === "") return;
      const res = await fetch("/api/analyze/relations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newId, text, candidates }),
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) return;
      const raw =
        typeof data === "object" && data !== null && "edges" in data
          ? (data as { edges: unknown }).edges
          : [];
      if (!Array.isArray(raw)) return;
      const known = new Set(candidates.map((c) => c.id));
      const records: EdgeEntry[] = [];
      for (const e of raw.slice(0, 20)) {
        if (typeof e !== "object" || e === null) continue;
        const edge = e as ProposedEdgeRaw;
        if (typeof edge.toId !== "string" || !known.has(edge.toId)) continue;
        if (typeof edge.type !== "string" || edge.type.trim() === "") continue;
        if (typeof edge.reason !== "string" || edge.reason.trim() === "") {
          continue;
        }
        if (typeof edge.score !== "number" || edge.score < CANDIDATE_THRESHOLD) {
          continue;
        }
        records.push({
          id: makeEdgeId(newId, edge.toId),
          fromId: newId,
          toId: edge.toId,
          type: edge.type,
          reason: edge.reason.trim().slice(0, 500),
          score: Math.max(0, Math.min(1, Math.round(edge.score * 100) / 100)),
        });
      }
      if (records.length === 0) return;
      await db.edges.bulkPut(records);
    } catch {
      // 失敗無視（マップ画面で再試行可）
    }
  })();
}

const INITIAL_PROGRESS: AnalyzeProgress = { stage: "要約", done: 0, total: 3 };

function makeQuizId(articleId: string, index: number): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.floor(Math.random() * 1e9).toString(36);
  void articleId;
  return `quiz-${Date.now()}-${index}-${rand}`;
}

/** Objective検証済みデータをQuizEntry（ルート5問）＋LearnEventに写す。 */
export function toQuizRecords(
  articleId: string,
  quiz: ObjectiveQuizSet,
  now: Date = new Date(),
): { quizzes: QuizEntry[]; events: LearnEvent[] } {
  const dueAt = new Date(now.getTime() + 86_400_000).toISOString();
  const quizzes: QuizEntry[] = [];
  const events: LearnEvent[] = [];
  quiz.questions.forEach((q, i) => {
    const quizId = makeQuizId(articleId, i);
    quizzes.push({
      id: quizId,
      articleId,
      type: "objective",
      question: q.prompt,
      answer: formatCorrectAnswer(q),
      format: q.format,
      mode: q.mode,
      skill: skillForFormat(q.format),
      payload: q,
    });
    events.push({
      id: `learn-${quizId}`,
      articleId,
      kind: "quiz",
      dueAt,
      level: 1,
    });
  });
  return { quizzes, events };
}

/**
 * 抜粋＋最終文で `/api/analyze/quiz` を1回呼び、ObjectiveQuizSetSchema検証後に
 * db.quizzes＋db.learnEventsへ保存する。失敗時は投げる（呼び出し側で
 * 記事温存＋quizCount:0にする）。ブラウザからOllama直呼びはしない。
 * 同一記事にobjectiveルートが既にあれば再取得せず件数を返す。
 */
export async function fetchAndSaveQuizzes(
  articleId: string,
  overview: Overview,
  opts?: { model?: string; signal?: AbortSignal; excerpts?: string[] },
): Promise<number> {
  const existing = (await db.quizzes.toArray()).filter(
    (q) =>
      q.articleId === articleId &&
      q.type === "objective" &&
      !q.parentQuizId,
  );
  if (existing.length > 0) return existing.length;
  const source = buildQuizSourceText(overview, opts?.excerpts);
  if (source.trim() === "") throw new Error("確認できない");
  opts?.signal?.throwIfAborted();
  const model = opts?.model?.trim() ?? "";
  const res = await fetch("/api/analyze/quiz", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: source,
      ...(model !== "" ? { model } : {}),
    }),
    ...(opts?.signal ? { signal: opts.signal } : {}),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      typeof data === "object" && data !== null && "message" in data
        ? String((data as { message: unknown }).message)
        : "確認できない";
    throw new Error(message || "確認できない");
  }
  // 応答は { questions, fromCache }。問題セット部分だけを取り出して検証する。
  const questions =
    typeof data === "object" && data !== null && "questions" in data
      ? (data as { questions: unknown }).questions
      : undefined;
  const parsed = ObjectiveQuizSetSchema.safeParse({ questions });
  if (!parsed.success) throw new Error("確認できない");
  const { quizzes, events } = toQuizRecords(articleId, parsed.data);
  if (quizzes.length === 0) return 0;
  // quizzes＋learnEventsは一体で書く（片方だけ残さない）。
  await db.transaction("rw", [db.quizzes, db.learnEvents], async () => {
    await db.quizzes.bulkPut(quizzes);
    await db.learnEvents.bulkPut(events);
  });
  return quizzes.length;
}

const INITIAL_STATE: AnalyzeState = {
  data: null,
  fromCache: false,
  error: null,
  quizError: null,
  busy: false,
  progress: INITIAL_PROGRESS,
  articleId: null,
  analyzedAt: null,
};

export function useAnalyze() {
  const [state, setState] = useState<AnalyzeState>(INITIAL_STATE);
  const controllerRef = useRef<AbortController | null>(null);
  /** クライアント側の重複防止: dedupeKey→分析結果。同一キー再投入はfetchしない。 */
  const dedupeRef = useRef(new Map<string, Overview>());

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  const reset = useCallback(() => {
    cancel();
    setState(INITIAL_STATE);
  }, [cancel]);

  const runAnalyze = useCallback(
    async (
      text: string,
      opts?: { model?: string },
    ): Promise<{ overview: Overview; fromCache: boolean } | null> => {
      // 同時実行1: 処理中は新規受付しない
      if (controllerRef.current) return null;
      const model = opts?.model?.trim() ?? "";
      // 経路判定はサーバーと同一（lib/chunk共用）: 短文は高速3段階(total:3)、
      // 長文のみ階層4段階。サーバーは単一fetchで進捗を配信しないため、以下の
      // stage遷移は粗い目安であり、1/4〜4/4の厳密な完了率を主張しない。
      // doneを飛ばさず 要約→束ね→要点→背景→完了 の順に進める。
      const hierarchical = isHierarchicalInput(text);
      const total = hierarchical ? 4 : 3;
      // 同一ハッシュ＋同一モデルは再推論せずキャッシュ表示
      const cached = dedupeRef.current.get(dedupeKey(text, model));
      if (cached) {
        setState({
          data: cached,
          fromCache: true,
          error: null,
          quizError: null,
          busy: false,
          progress: { stage: "完了", done: total, total },
          articleId: null,
          analyzedAt: new Date().toISOString(),
        });
        return { overview: cached, fromCache: true };
      }
      const controller = new AbortController();
      controllerRef.current = controller;
      setState({
        data: null,
        fromCache: false,
        error: null,
        quizError: null,
        busy: true,
        progress: { stage: "要約", done: 0, total },
        articleId: null,
        analyzedAt: null,
      });
      try {
        if (hierarchical) {
          setState((s) => ({ ...s, progress: { stage: "束ね", done: 1, total: 4 } }));
        }
        const res = await fetch("/api/analyze/overview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, ...(model !== "" ? { model } : {}) }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as
          | (Overview & { fromCache?: unknown; message?: unknown })
          | null;
        if (!res.ok) {
          const message =
            data && typeof data.message === "string" && data.message !== ""
              ? data.message
              : "確認できない";
          setState((s) => ({
            ...s,
            busy: false,
            error: message,
            progress: { stage: "完了", done: total, total },
          }));
          return null;
        }
        // fetchは一括応答のため、ここで要点(短文1/3・長文2/4)→背景へ進める。
        // 束ね→背景の直接遷移（done:2飛ばし）はしない。
        setState((s) => ({
          ...s,
          progress: hierarchical
            ? { stage: "要点", done: 2, total: 4 }
            : { stage: "要点", done: 1, total: 3 },
        }));
        const overview = data as Overview & { fromCache?: unknown };
        const result: Overview = {
          summary: overview.summary,
          points: overview.points,
          background: overview.background,
          provenance: overview.provenance,
        };
        const fromCache = overview.fromCache === true;
        dedupeRef.current.set(dedupeKey(text, model), result);
        const analyzedAt = new Date().toISOString();
        if (!hierarchical) {
          setState((s) => ({ ...s, progress: { stage: "背景", done: 2, total: 3 } }));
        } else {
          setState((s) => ({ ...s, progress: { stage: "背景", done: 3, total: 4 } }));
        }
        setState({          data: result,
          fromCache,
          error: null,
          quizError: null,
          busy: false,
          progress: { stage: "完了", done: total, total },
          articleId: null,
          analyzedAt,
        });
        return { overview: result, fromCache };
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") {
          setState((s) => ({ ...s, busy: false }));
          return null;
        }
        setState((s) => ({
          ...s,
          busy: false,
          error: "確認できない",
          progress: { stage: "完了", done: total, total },
        }));
        return null;
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }
    },
    [],
  );

  const analyze = useCallback(
    async (text: string, opts?: { model?: string }): Promise<Overview | null> => {
      const r = await runAnalyze(text, opts);
      return r ? r.overview : null;
    },
    [runAnalyze],
  );

  /**
   * 分析して保存する。公開日（publishedAt）・分析日（analyzedAt）・
   * 保存日時（savedAt/updatedAt＝保存時）は分離して記録する。
   * 失敗時（Ollama停止など）は投げずにnullを返し、state.errorに指定文言を残す。
   * 問題生成だけ失敗した場合は記事を残し、state.quizErrorに問題用の文言を残す。
   * 偽の結果は作らない。
   */
  const analyzeAndSave = useCallback(
    async (input: AnalyzeAndSaveInput): Promise<AnalyzeAndSaveResult | null> => {
      const text = (input.text ?? "").trim();
      if (text === "") {
        setState((s) => ({ ...s, error: "確認できない" }));
        return null;
      }
      const r = await runAnalyze(text, { model: input.model });
      if (!r) return null;
      const analyzedAt = new Date().toISOString();
      const flat = text.replace(/\s+/g, " ").trim();
      const title =
        typeof input.title === "string" && input.title.trim() !== ""
          ? input.title.trim()
          : flat.slice(0, 80) || "無題の記事";
      const baseTotal = isHierarchicalInput(text) ? 4 : 3;
      const quizTotal = baseTotal + 1;
      // runAnalyze終了時点でbusy:falseのため、記事＋問題フェーズは占有し直す。
      // busy:true＋進捗「問題」でボタンを無効化し、キャンセルを有効にする。
      // 成功・外側catchでbusyを落とす。内側の問題失敗では落とさない。
      const saveController = new AbortController();
      controllerRef.current = saveController;
      setState((s) => ({
        ...s,
        busy: true,
        error: null,
        quizError: null,
        progress: { stage: "問題", done: baseTotal, total: quizTotal },
      }));
      try {
        const excerpts = buildExcerpts(text);
        const record = await saveArticle({
          title,
          site: input.site,
          url: input.url,
          publishedAt: input.publishedAt ?? null,
          analyzedAt,
          category: input.category,
          excerpt: excerpts,
          excerptTotalChars: input.totalChars ?? flat.length,
          summary: r.overview.summary,
          points: [...r.overview.points],
          background: r.overview.background,
        });
        setState((s) => ({
          ...s,
          articleId: record.id,
          analyzedAt,
        }));
        // 保存直後の問題自動生成は記事保存の後・関連提案の前。失敗しても記事は残す。
        // 記事保存のたびに呼び、overviewがfromCache:true（再分析キャッシュ）でも
        // 新しい記事へ5問を付ける。同一記事にobjectiveルートが既にあれば
        // fetchAndSaveQuizzes側が再取得せずその件数を返す（重複・再生成を防ぐ）。
        let quizCount = 0;
        let quizError: string | null = null;
        try {
          quizCount = await fetchAndSaveQuizzes(record.id, r.overview, {
            model: input.model,
            signal: saveController.signal,
            excerpts,
          });
        } catch (e) {
          if (e instanceof DOMException && e.name === "AbortError") {
            // キャンセル時は記事を残し、問題なしで確定する（エラー表示しない）。
            quizCount = 0;
          } else {
            quizError = "記事は保存しましたが、問題の生成に失敗しました";
            quizCount = 0;
          }
        }
        setState((s) => ({
          ...s,
          busy: false,
          articleId: record.id,
          analyzedAt,
          quizError,
          progress: { stage: "完了", done: quizTotal, total: quizTotal },
        }));
        // 保存直後の関連提案はfire-and-forget（失敗しても保存フローは壊さない）
        proposeRelationsFireAndForget(record.id, r.overview);
        return { articleId: record.id, fromCache: r.fromCache, analyzedAt, quizCount };
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") {
          setState((s) => ({
            ...s,
            busy: false,
            progress: { stage: "完了", done: quizTotal, total: quizTotal },
          }));
          return null;
        }
        setState((s) => ({
          ...s,
          busy: false,
          error: "確認できない",
          progress: { stage: "完了", done: quizTotal, total: quizTotal },
        }));
        return null;
      } finally {
        if (controllerRef.current === saveController) controllerRef.current = null;
      }
    },
    [runAnalyze],
  );

  return { ...state, analyze, analyzeAndSave, cancel, reset };
}
