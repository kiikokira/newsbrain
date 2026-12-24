// tests/quiz-bank.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockedDb = vi.hoisted(() => ({ current: null as FakeD1 | null }));

vi.mock("../lib/cloudflare/env", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/cloudflare/env")>();
  return {
    ...actual,
    getBinding: (name: "DB" | "AI") =>
      name === "DB" ? mockedDb.current : actual.getBinding(name),
  };
});

import {
  clearQuizBankMemoryForTests,
  getQuizBank,
  putQuizBank,
} from "../lib/quiz-bank";

interface FakeD1State {
  rows: Map<string, Record<string, unknown>>;
  sqls: string[];
  failGet: boolean;
  failPut: boolean;
}

interface FakeD1 {
  state: FakeD1State;
  prepare: (sql: string) => {
    bind: (...args: unknown[]) => {
      run: () => Promise<unknown>;
      first: <T = Record<string, unknown>>() => Promise<T | null>;
    };
  };
}

function createFakeD1(): FakeD1 {
  const state: FakeD1State = {
    rows: new Map(),
    sqls: [],
    failGet: false,
    failPut: false,
  };
  return {
    state,
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async run() {
              state.sqls.push(sql);
              if (state.failPut) throw new Error("D1 write failed");
              if (/^\s*INSERT OR REPLACE INTO quiz_bank/i.test(sql)) {
                const [content_key, prompt_version, model, payload_json, created_at] =
                  args as string[];
                state.rows.set(content_key, {
                  prompt_version,
                  model,
                  payload_json,
                  created_at,
                });
              }
              return { success: true };
            },
            async first<T = Record<string, unknown>>() {
              state.sqls.push(sql);
              if (state.failGet) throw new Error("D1 read failed");
              if (/FROM quiz_bank/i.test(sql)) {
                const row = state.rows.get(String(args[0]));
                return (row ?? null) as T | null;
              }
              return null;
            },
          };
        },
      };
    },
  };
}

beforeEach(() => {
  clearQuizBankMemoryForTests();
  mockedDb.current = null;
});

describe("quiz bank memory", () => {
  it("メモリのみでput/getし、clearQuizBankMemoryForTestsで消える", async () => {
    expect(await getQuizBank("missing")).toBeNull();
    const payload = { questions: [{ mode: "choice" }] };
    await putQuizBank({
      key: "k1",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload,
    });
    expect(await getQuizBank("k1")).toEqual(payload);
    clearQuizBankMemoryForTests();
    expect(await getQuizBank("k1")).toBeNull();
  });

  it("JSONで100,000字を超えるpayloadは保存しない", async () => {
    const big = { text: "a".repeat(100_000) };
    await putQuizBank({
      key: "big",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload: big,
    });
    expect(await getQuizBank("big")).toBeNull();
  });
});

describe("quiz bank D1", () => {
  it("INSERT OR REPLACEで保存し、メモリクリア後もD1から読み戻す", async () => {
    const fake = createFakeD1();
    mockedDb.current = fake;
    const payload = { questions: [{ mode: "choice", prompt: "Q" }] };
    await putQuizBank({
      key: "k-d1",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload,
    });
    expect(
      fake.state.sqls.some((sql) =>
        sql.includes("INSERT OR REPLACE INTO quiz_bank"),
      ),
    ).toBe(true);
    clearQuizBankMemoryForTests();
    expect(await getQuizBank("k-d1")).toEqual(payload);
  });

  it("D1のget失敗時はメモリへフォールバックする", async () => {
    const fake = createFakeD1();
    mockedDb.current = fake;
    const payload = { questions: [{ mode: "order" }] };
    await putQuizBank({
      key: "k-fallback",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload,
    });
    fake.state.failGet = true;
    expect(await getQuizBank("k-fallback")).toEqual(payload);
  });

  it("D1の書き込み失敗でもメモリに保存して返せる", async () => {
    const fake = createFakeD1();
    fake.state.failPut = true;
    mockedDb.current = fake;
    const payload = { questions: [{ mode: "classify" }] };
    await putQuizBank({
      key: "k-write-fail",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload,
    });
    expect(await getQuizBank("k-write-fail")).toEqual(payload);
  });

  it("D1書き込みの100,000字超はD1にもメモリにも保存しない", async () => {
    const fake = createFakeD1();
    mockedDb.current = fake;
    const big = { text: "a".repeat(100_000) };
    await putQuizBank({
      key: "big-d1",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload: big,
    });
    expect(
      fake.state.sqls.some((sql) => sql.includes("INSERT OR REPLACE")),
    ).toBe(false);
    fake.state.failGet = true;
    expect(await getQuizBank("big-d1")).toBeNull();
  });
});
