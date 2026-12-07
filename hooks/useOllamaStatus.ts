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
  const [state, setState] = useState<OllamaStatusState>(() =>
    classifyStatus(undefined, false),
  );
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    setBusy(true);
    setState(classifyStatus(undefined, true));
    try {
      const res = await fetch("/api/ollama/status", { cache: "no-store" });
      if (!mounted.current) return;
      if (!res.ok) {
        setModels([]);
        setState(classifyStatus(undefined, false, true));
        return;
      }
      const data = (await res.json()) as {
        ok?: unknown;
        models?: unknown;
      };
      const nextModels = Array.isArray(data.models)
        ? (data.models as unknown[]).filter(
            (m): m is string => typeof m === "string",
          )
        : [];
      const ok = data.ok === true;
      setModels(ok ? nextModels : []);
      setState(
        classifyStatus(
          ok ? { ok, models: nextModels } : { ok: false, models: [] },
          false,
        ),
      );
    } catch {
      if (!mounted.current) return;
      setModels([]);
      setState(classifyStatus(undefined, false, true));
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
