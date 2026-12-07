/**
 * サーバー専用モジュール: AI同時実行1のための共有ミューテックス。
 * 全 `app/api/analyze/*` 経路と `/api/ollama/chat` プロキシで共用し、
 * Ollamaへの同時投入をプロセス全体で1に抑える（per-routeではなく共有）。
 * クライアントコンポーネント（"use client"）からはimportしないこと。
 */

let tail: Promise<void> = Promise.resolve();

/** 前の処理が終わるまで待ってからfnを実行する。失敗しても列は詰まらせない。 */
export async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  const prev = tail;
  let release!: () => void;
  tail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}
