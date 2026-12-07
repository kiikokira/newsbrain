"use client";

/**
 * 概要分析フック。ブラウザからOllamaを直接呼ばず、
 * 必ずNext.jsサーバー（`/api/analyze/overview`）経由で取得する。
 * AI同時実行1（busy中は新規受付しない）、段階進捗、キャンセル対応。
 * 同一ハッシュ＋同一モデルは再推論せずクライアントキャッシュを表示し、
 * analyzeAndSaveで分析→保存（公開日/分析日/保存日時を分離）を一括する。
 */
import { useCallback, useRef, useState } from "react";
import type { Overview } from "../lib/schemas";
import { buildExcerpts, dedupeKey } from "../lib/cache";
import { saveArticle } from "../lib/repo/articles";

export type AnalyzeStage = "要約" | "要点" | "背景" | "完了";

export interface AnalyzeProgress {
  stage: AnalyzeStage;
  done: number;
  total: number;
}

export interface AnalyzeState {
  data: Overview | null;
  fromCache: boolean;
  error: string | null;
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
  model?: string;
  category?: string;
}

export interface AnalyzeAndSaveResult {
  articleId: string;
  fromCache: boolean;
  analyzedAt: string;
}

const INITIAL_PROGRESS: AnalyzeProgress = { stage: "要約", done: 0, total: 3 };

const INITIAL_STATE: AnalyzeState = {
  data: null,
  fromCache: false,
  error: null,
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
      // 同一ハッシュ＋同一モデルは再推論せずキャッシュ表示
      const cached = dedupeRef.current.get(dedupeKey(text, model));
      if (cached) {
        setState({
          data: cached,
          fromCache: true,
          error: null,
          busy: false,
          progress: { stage: "完了", done: 3, total: 3 },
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
        busy: true,
        progress: { stage: "要約", done: 0, total: 3 },
        articleId: null,
        analyzedAt: null,
      });
      try {
        setState((s) => ({ ...s, progress: { stage: "要点", done: 1, total: 3 } }));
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
            progress: { stage: "完了", done: 3, total: 3 },
          }));
          return null;
        }
        setState((s) => ({ ...s, progress: { stage: "背景", done: 2, total: 3 } }));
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
        setState({
          data: result,
          fromCache,
          error: null,
          busy: false,
          progress: { stage: "完了", done: 3, total: 3 },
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
          progress: { stage: "完了", done: 3, total: 3 },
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
      try {
        const record = await saveArticle({
          title,
          site: input.site,
          url: input.url,
          publishedAt: input.publishedAt ?? null,
          analyzedAt,
          category: input.category,
          excerpt: buildExcerpts(text),
          summary: r.overview.summary,
          points: [...r.overview.points],
          background: r.overview.background,
        });
        setState((s) => ({ ...s, articleId: record.id, analyzedAt }));
        return { articleId: record.id, fromCache: r.fromCache, analyzedAt };
      } catch {
        setState((s) => ({ ...s, error: "確認できない" }));
        return null;
      }
    },
    [runAnalyze],
  );

  return { ...state, analyze, analyzeAndSave, cancel, reset };
}
