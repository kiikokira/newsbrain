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
  noFirst: boolean;
  allReturnsArray: boolean;
}

interface FakeBoundMethods {
  run: () => Promise<unknown>;
  first?: <T = Record<string, unknown>>() => Promise<T | null>;
  all?: <T = Record<string, unknown>>() => Promise<{ results: T[] } | T[]>;
}

class FakeBoundBase {
  constructor(
    protected readonly state: FakeD1State,
    protected readonly sql: string,
    protected readonly args: unknown[],
  ) {}

  async run(): Promise<unknown> {
    if (!(this instanceof FakeBoundBase)) {
      throw new TypeError("Illegal invocation");
    }
    this.state.sqls.push(this.sql);
    if (this.state.failPut) throw new Error("D1 write failed");
    if (/^\s*INSERT OR REPLACE INTO quiz_bank/i.test(this.sql)) {
      const [content_key, prompt_version, model, payload_json, created_at] =
        this.args as string[];
      this.state.rows.set(content_key, {
        prompt_version,
        model,
        payload_json,
        created_at,
      });
    }
    return { success: true };
  }

  protected readRows<T>(): T[] {
    const rows: T[] = [];
    if (/FROM quiz_bank/i.test(this.sql)) {
      const row = this.state.rows.get(String(this.args[0]));
      if (row) rows.push(row as T);
    }
    return rows;
  }
}

class FakeBoundStatement extends FakeBoundBase implements FakeBoundMethods {
  async first<T = Record<string, unknown>>(): Promise<T | null> {
    if (!(this instanceof FakeBoundStatement)) {
      throw new TypeError("Illegal invocation");
    }
    this.state.sqls.push(this.sql);
    if (this.state.failGet) throw new Error("D1 read failed");
    return (this.readRows<T>()[0] ?? null) as T | null;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] } | T[]> {
    if (!(this instanceof FakeBoundStatement)) {
      throw new TypeError("Illegal invocation");
    }
    this.state.sqls.push(this.sql);
    if (this.state.failGet) throw new Error("D1 read failed");
    const rows = this.readRows<T>();
    return this.state.allReturnsArray ? rows : { results: rows };
  }
}

class FakeBoundAllOnly extends FakeBoundBase implements FakeBoundMethods {
  async all<T = Record<string, unknown>>(): Promise<{ results: T[] } | T[]> {
    if (!(this instanceof FakeBoundAllOnly)) {
      throw new TypeError("Illegal invocation");
    }
    this.state.sqls.push(this.sql);
    if (this.state.failGet) throw new Error("D1 read failed");
    const rows = this.readRows<T>();
    return this.state.allReturnsArray ? rows : { results: rows };
  }
}

class FakeD1 {
  readonly state: FakeD1State;

  constructor(
    options: Partial<Pick<FakeD1State, "noFirst" | "allReturnsArray">> = {},
  ) {
    this.state = {
      rows: new Map(),
      sqls: [],
      failGet: false,
      failPut: false,
      noFirst: options.noFirst ?? false,
      allReturnsArray: options.allReturnsArray ?? false,
    };
  }

  prepare(sql: string): { bind: (...args: unknown[]) => FakeBoundMethods } {
    return {
      bind: (...args: unknown[]) =>
        this.state.noFirst
          ? new FakeBoundAllOnly(this.state, sql, args)
          : new FakeBoundStatement(this.state, sql, args),
    };
  }
}

function createFakeD1(
  options: Partial<Pick<FakeD1State, "noFirst" | "allReturnsArray">> = {},
): FakeD1 {
  return new FakeD1(options);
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

  it("firstが無いD1実装ではall（results形式・配列形式）から読み戻す", async () => {
    for (const allReturnsArray of [false, true]) {
      clearQuizBankMemoryForTests();
      const fake = createFakeD1({ noFirst: true, allReturnsArray });
      mockedDb.current = fake;
      const payload = { questions: [{ mode: "choice", prompt: "all" }] };
      await putQuizBank({
        key: `k-all-${String(allReturnsArray)}`,
        promptVersion: "quiz-v4-objective",
        model: "m1",
        payload,
      });
      clearQuizBankMemoryForTests();
      expect(await getQuizBank(`k-all-${String(allReturnsArray)}`)).toEqual(
        payload,
      );
    }
  });

  it("D1のpayloadが壊れているときは例外にせずnull（メモリがあればメモリ）へフォールバックする", async () => {
    const fake = createFakeD1();
    mockedDb.current = fake;
    fake.state.rows.set("broken", {
      prompt_version: "quiz-v4-objective",
      model: "m1",
      payload_json: "{not json",
      created_at: "2026-12-24T00:00:00.000Z",
    });
    expect(await getQuizBank("broken")).toBeNull();

    const payload = { questions: [{ mode: "order" }] };
    await putQuizBank({
      key: "broken-with-memory",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload,
    });
    fake.state.rows.set("broken-with-memory", {
      prompt_version: "quiz-v4-objective",
      model: "m1",
      payload_json: "{broken",
      created_at: "2026-12-24T00:00:00.000Z",
    });
    expect(await getQuizBank("broken-with-memory")).toEqual(payload);
  });

  it("直列化できないpayloadはD1にもメモリにも保存しない", async () => {
    const fake = createFakeD1();
    mockedDb.current = fake;
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await putQuizBank({
      key: "circular",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload: circular,
    });
    await putQuizBank({
      key: "throwing-to-json",
      promptVersion: "quiz-v4-objective",
      model: "m1",
      payload: {
        toJSON() {
          throw new Error("cannot serialize");
        },
      },
    });
    expect(await getQuizBank("circular")).toBeNull();
    expect(await getQuizBank("throwing-to-json")).toBeNull();
    expect(
      fake.state.sqls.some((sql) => sql.includes("INSERT OR REPLACE")),
    ).toBe(false);
  });
});
