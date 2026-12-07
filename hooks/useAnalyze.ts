"use client";

/**
 * 概要分析フック。ブラウザからOllamaを直接呼ばず、
 * 必ずNext.jsサーバー（`/api/analyze/overview`）経由で取得する。
 * AI同時実行1（busy中は新規受付しない）、段階進捗、キャンセル対応。
 */
import { useCallback, useRef, useState } from "react";
import type { Overview } from "../lib/schemas";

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
}

const INITIAL_PROGRESS: AnalyzeProgress = { stage: "要約", done: 0, total: 3 };

export function useAnalyze() {
  const [state, setState] = useState<AnalyzeState>({
    data: null,
    fromCache: false,
    error: null,
    busy: false,
    progress: INITIAL_PROGRESS,
  });
  const controllerRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  const reset = useCallback(() => {
    cancel();
    setState({
      data: null,
      fromCache: false,
      error: null,
      busy: false,
      progress: INITIAL_PROGRESS,
    });
  }, [cancel]);

  const analyze = useCallback(
    async (text: string, opts?: { model?: string }): Promise<Overview | null> => {
      // 同時実行1: 処理中は新規受付しない
      if (controllerRef.current) return null;
      const controller = new AbortController();
      controllerRef.current = controller;
      setState({
        data: null,
        fromCache: false,
        error: null,
        busy: true,
        progress: { stage: "要約", done: 0, total: 3 },
      });
      try {
        setState((s) => ({ ...s, progress: { stage: "要点", done: 1, total: 3 } }));
        const res = await fetch("/api/analyze/overview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, ...(opts?.model ? { model: opts.model } : {}) }),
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
        setState({
          data: result,
          fromCache: overview.fromCache === true,
          error: null,
          busy: false,
          progress: { stage: "完了", done: 3, total: 3 },
        });
        return result;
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

  return { ...state, analyze, cancel, reset };
}
