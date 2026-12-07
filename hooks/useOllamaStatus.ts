"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  classifyStatus,
  type OllamaStatusState,
} from "../lib/ollama";

export interface OllamaStatus {
  state: OllamaStatusState;
  models: string[];
  /** 手動テストや初回取得の実行中 */
  busy: boolean;
  /** 手動で再取得する（マウント時は自動で1回のみ、pollingしない） */
  refresh: () => Promise<void>;
}

/**
 * マウント時に1回だけ取得し、あとは手動テストでのみ更新する。
 * pollingはしない。busy時は state が "busy"（処理中表示）になる。
 */
export function useOllamaStatus(): OllamaStatus {
  const [state, setState] = useState<OllamaStatusState>("checking");
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    setBusy(true);
    setState("busy");
    try {
      const res = await fetch("/api/ollama/status", { cache: "no-store" });
      if (!mounted.current) return;
      if (!res.ok) {
        setModels([]);
        setState("error");
        return;
      }
      const data = (await res.json()) as {
        state?: OllamaStatusState;
        models?: string[];
      };
      const nextModels = Array.isArray(data.models) ? data.models : [];
      setModels(nextModels);
      if (data.state === "connected" || data.state === "down" || data.state === "no-model") {
        setState(data.state);
      } else {
        setState(classifyStatus({ ok: true, models: nextModels }, false));
      }
    } catch {
      if (!mounted.current) return;
      setModels([]);
      setState("error");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  return { state, models, busy, refresh };
}
