import { describe, expect, it, vi } from "vitest";
import type { AttemptEntry, QuizEntry } from "../lib/db";
import type { ObjectiveQuiz } from "../lib/schemas";
import { formatCorrectAnswer } from "../lib/objective-grading";
import { skillForFormat } from "../lib/objective-quiz";
import {
  buildTransferCandidates,
  createChildQuizRecord,
  isObjectiveQuiz,
  pickExistingChild,
  pickReusableRoot,
  shouldTransferOnReview,
  TRANSFER_FALLBACK_REASON,
  type TransferArticle,
} from "../lib/review-transfer";
import { resolveReviewQuiz } from "../lib/review-transfer-client";

type ObjectiveEntry = QuizEntry & { type: "objective"; payload: ObjectiveQuiz };

function choiceQuiz(
  prompt: string,
  format: "key_point" | "data_reading" = "key_point",
): ObjectiveQuiz {
  if (format === "data_reading") {
    return {
      mode: "choice",
      format,
      prompt,
      material: "売上は1000億円だった。",
      options: [
        { id: "o1", text: "売上は1000億円だった。" },
        { id: "o2", text: "売上は1000億円を下回った。" },
        { id: "o3", text: "売上は1000億円を大きく超えた。" },
      ],
      answerId: "o1",
      explanation: {
        correct: "資料に売上1000億円と記載されている。",
        wrongChoices: [
          { optionId: "o2", reason: "資料の1000億円と矛盾する。" },
          { optionId: "o3", reason: "資料の1000億円と矛盾する。" },
        ],
        essayTip: "資料の記述と推測を区別する。",
        background: "背景知識。",
      },
    };
  }
  return {
    mode: "choice",
    format,
    prompt,
    options: [
      { id: "o1", text: "表面的なテーマ" },
      { id: "o2", text: "本質的な主張" },
      { id: "o3", text: "本文にない主張" },
    ],
    answerId: "o2",
    explanation: {
      correct: "本文で本質的な主張として述べられている。",
      wrongChoices: [
        { optionId: "o1", reason: "表面的なテーマにとどまっている。" },
        { optionId: "o3", reason: "本文に根拠がない。" },
      ],
      essayTip: "主張とテーマを区別する。",
      background: "背景知識。",
    },
  };
}

function makeRoot(
  id: string,
  articleId: string,
  payload: ObjectiveQuiz = choiceQuiz("元の問題文はどれか。", "data_reading"),
  extra: Partial<QuizEntry> = {},
): ObjectiveEntry {
  return {
    id,
    articleId,
    ...extra,
    type: "objective",
    question: payload.prompt,
    answer: formatCorrectAnswer(payload),
    format: payload.format,
    mode: payload.mode,
    skill: skillForFormat(payload.format),
    payload,
  };
}

function makeAttempt(
  id: string,
  quizId: string,
  at: string,
  extra: Partial<AttemptEntry> = {},
): AttemptEntry {
  return {
    id,
    quizId,
    articleId: "a-root",
    correct: false,
    at,
    ...extra,
  };
}

function article(
  id: string,
  savedAt: string,
  extra: Partial<TransferArticle> = {},
): TransferArticle {
  return { id, title: `Title ${id}`, savedAt, ...extra };
}

describe("isObjectiveQuiz", () => {
  it("objectiveで有効なpayloadのときだけtrue", () => {
    const root = makeRoot("root", "a-root");
    expect(isObjectiveQuiz(root)).toBe(true);
    expect(isObjectiveQuiz(null)).toBe(false);
    expect(isObjectiveQuiz(undefined)).toBe(false);
    expect(
      isObjectiveQuiz({
        id: "legacy",
        articleId: "a-root",
        type: "short",
        question: "旧問題",
        answer: "答え",
      }),
    ).toBe(false);
    expect(
      isObjectiveQuiz({
        ...root,
        payload: undefined,
      }),
    ).toBe(false);
    expect(
      isObjectiveQuiz({
        ...root,
        payload: { mode: "choice", format: "key_point" } as ObjectiveQuiz,
      }),
    ).toBe(false);
  });
});

describe("shouldTransferOnReview", () => {
  const root = makeRoot("root", "a-root");
  const child = makeRoot(
    "child",
    "a-child",
    choiceQuiz("子問題はどれか。", "data_reading"),
    { parentQuizId: root.id, origin: "transfer" },
  );
  const quizById = new Map<string, QuizEntry>([
    [root.id, root],
    [child.id, child],
  ]);

  it("ルートと子問題の試行をまとめ、最新が不正解のときだけtrue", () => {
    const wrongLatest = [
      makeAttempt("a1", root.id, "2026-12-24T01:00:00.000Z", { correct: true }),
      makeAttempt("a2", child.id, "2026-12-24T02:00:00.000Z", {
        correct: false,
        rootQuizId: root.id,
      }),
    ];
    expect(shouldTransferOnReview(root.id, wrongLatest, quizById)).toBe(true);

    const correctLatest = [
      ...wrongLatest,
      makeAttempt("a3", root.id, "2026-12-24T03:00:00.000Z", { correct: true }),
    ];
    expect(shouldTransferOnReview(root.id, correctLatest, quizById)).toBe(false);

    const rootOnlyWrong = [
      makeAttempt("b1", root.id, "2026-12-24T01:00:00.000Z", { correct: false }),
    ];
    expect(shouldTransferOnReview(root.id, rootOnlyWrong, quizById)).toBe(true);

    expect(shouldTransferOnReview(root.id, [], quizById)).toBe(false);
    expect(
      shouldTransferOnReview(
        root.id,
        [makeAttempt("c1", "other", "2026-12-24T01:00:00.000Z")],
        quizById,
      ),
    ).toBe(false);
  });
});

describe("pickExistingChild", () => {
  const root = makeRoot("root", "a-root");
  const child1 = makeRoot("child-1", "a-1", choiceQuiz("子1"), {
    parentQuizId: root.id,
    origin: "transfer",
  });
  const child2 = makeRoot("child-2", "a-2", choiceQuiz("子2"), {
    parentQuizId: root.id,
    origin: "transfer",
  });
  const child3 = makeRoot("child-3", "a-3", choiceQuiz("子3"), {
    parentQuizId: root.id,
    origin: "reuse",
  });
  const unrelated = makeRoot("other", "a-9");

  it("未解答の子を優先する", () => {
    const attempts = [
      makeAttempt("a1", child1.id, "2026-12-24T01:00:00.000Z"),
      makeAttempt("a2", child2.id, "2026-12-24T02:00:00.000Z"),
    ];
    const picked = pickExistingChild(
      root,
      [root, child1, child2, child3, unrelated],
      attempts,
    );
    expect(picked?.id).toBe(child3.id);
  });

  it("全員解答済みなら最終試行が最も古い子を返す", () => {
    const attempts = [
      makeAttempt("a1", child1.id, "2026-12-24T08:00:00.000Z"),
      makeAttempt("a1b", child1.id, "2026-12-24T12:00:00.000Z"),
      makeAttempt("a2", child2.id, "2026-12-24T10:00:00.000Z"),
      makeAttempt("a3", child3.id, "2026-12-24T11:00:00.000Z"),
    ];
    const picked = pickExistingChild(
      root,
      [root, child1, child2, child3, unrelated],
      attempts,
    );
    expect(picked?.id).toBe(child2.id);
  });

  it("子問題がなければnull", () => {
    expect(pickExistingChild(root, [root, unrelated], [])).toBeNull();
  });
});

describe("pickReusableRoot", () => {
  const root = makeRoot("root", "a-root", choiceQuiz("元問題", "data_reading"));
  const otherFormat = makeRoot("other-format", "a-1", choiceQuiz("別形式", "key_point"));
  const sameArticle = makeRoot("same-article", "a-root", choiceQuiz("同記事", "data_reading"));
  const samePrompt = makeRoot("same-prompt", "a-2", choiceQuiz("元問題", "data_reading"));
  const child = makeRoot(
    "child",
    "a-3",
    choiceQuiz("子問題", "data_reading"),
    { parentQuizId: "x", origin: "transfer" },
  );
  const attempted = makeRoot("attempted", "a-4", choiceQuiz("既存1", "data_reading"));
  const unattempted = makeRoot("unattempted", "a-5", choiceQuiz("既存2", "data_reading"));
  const legacy: QuizEntry = {
    id: "legacy",
    articleId: "a-6",
    type: "short",
    question: "元問題",
    answer: "答え",
  };

  it("同format・別記事・同promptでないobjectiveルートだけを返し、未解答を優先する", () => {
    const quizzes = [
      root,
      otherFormat,
      sameArticle,
      samePrompt,
      child,
      legacy,
      attempted,
      unattempted,
    ];
    const attempts = [
      makeAttempt("a1", attempted.id, "2026-12-24T01:00:00.000Z", {
        correct: true,
      }),
    ];
    const picked = pickReusableRoot(root, quizzes, attempts);
    expect(picked?.id).toBe(unattempted.id);
  });

  it("未解答がなければ最初の再利用可能なルートを返す", () => {
    const quizzes = [root, otherFormat, sameArticle, samePrompt, child, attempted];
    const attempts = [
      makeAttempt("a1", attempted.id, "2026-12-24T01:00:00.000Z", {
        correct: true,
      }),
    ];
    expect(pickReusableRoot(root, quizzes, attempts)?.id).toBe(attempted.id);
  });

  it("再利用できるルートがなければnull", () => {
    expect(pickReusableRoot(root, [root, otherFormat, sameArticle, samePrompt], [])).toBeNull();
  });
});

describe("buildTransferCandidates", () => {
  const root = makeRoot("root", "a-root");

  it("元記事と内容が空の記事を除き、savedAt降順で最大3件・idはc1..c3・1500字以内にする", () => {
    const articles: TransferArticle[] = [
      article("a-root", "2026-12-24T00:00:00.000Z", { summary: "元記事の内容" }),
      article("a-empty", "2026-12-23T00:00:00.000Z", {
        summary: "   ",
        points: [],
        excerpt: [],
      }),
      article("a1", "2026-12-01T00:00:00.000Z", {
        summary: "要約1",
        points: ["要点1"],
        excerpt: ["抜粋1"],
      }),
      article("a2", "2026-12-03T00:00:00.000Z", { summary: "要約2" }),
      article("a3", "2026-12-02T00:00:00.000Z", { points: ["要点3"] }),
      article("a4", "2026-11-30T00:00:00.000Z", { excerpt: ["抜粋4"] }),
    ];
    const candidates = buildTransferCandidates(root, articles, [root]);
    expect(candidates.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    expect(candidates.map((c) => c.articleId)).toEqual(["a2", "a3", "a1"]);
    expect(candidates[0].text).toContain("要約2");
    expect(candidates[1].text).toContain("要点3");
    expect(candidates[2].text).toContain("要約1");
    expect(candidates[2].text).toContain("要点1");
    expect(candidates[2].text).toContain("抜粋1");
    expect(candidates.every((c) => c.text.length <= 1500)).toBe(true);
  });

  it("長いテキストは1500字に切り詰め、limitで件数を制限する", () => {
    const long = buildTransferCandidates(
      root,
      [article("a-long", "2026-12-24T00:00:00.000Z", { summary: "あ".repeat(2000) })],
      [root],
    );
    expect(long).toHaveLength(1);
    expect(long[0].id).toBe("c1");
    expect(long[0].articleId).toBe("a-long");
    expect(long[0].text.length).toBe(1500);

    const articles = [
      article("a1", "2026-12-03T00:00:00.000Z", { summary: "1" }),
      article("a2", "2026-12-02T00:00:00.000Z", { summary: "2" }),
      article("a3", "2026-12-01T00:00:00.000Z", { summary: "3" }),
    ];
    const limited = buildTransferCandidates(root, articles, [root], 2);
    expect(limited.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(limited.map((c) => c.articleId)).toEqual(["a1", "a2"]);
  });

  it("別記事がなければ空配列を返す", () => {
    expect(buildTransferCandidates(root, [], [root])).toEqual([]);
    expect(
      buildTransferCandidates(root, [article("a-root", "2026-12-24T00:00:00.000Z", { summary: "x" })], [root]),
    ).toEqual([]);
  });
});

describe("createChildQuizRecord", () => {
  const root = makeRoot("root", "a-root");
  const payload = choiceQuiz("転用問題はどれか。", "data_reading");
  const now = new Date("2026-12-24T00:00:00.000Z");

  it.each(["transfer", "reuse"] as const)(
    "origin=%s の子問題レコードを作り、LearnEventは作らない",
    (origin) => {
      const record = createChildQuizRecord({
        root,
        targetArticleId: "a-target",
        payload,
        origin,
        now,
      });
      expect(record.type).toBe("objective");
      expect(record.articleId).toBe("a-target");
      expect(record.parentQuizId).toBe(root.id);
      expect(record.origin).toBe(origin);
      expect(record.skill).toBe(skillForFormat(payload.format));
      expect(record.format).toBe(payload.format);
      expect(record.mode).toBe(payload.mode);
      expect(record.payload).toEqual(payload);
      expect(record.question).toBe(payload.prompt);
      expect(record.answer).toBe(formatCorrectAnswer(payload));
      expect(record.id).not.toBe(root.id);
      expect(record.id).not.toBe("");
      expect("event" in record).toBe(false);
      expect("learnEvent" in record).toBe(false);
    },
  );
});

describe("resolveReviewQuiz", () => {
  const rootPayload = choiceQuiz("元の問題文はどれか。", "data_reading");
  const root = makeRoot("root", "a-root", rootPayload);
  const wrongAttempt = makeAttempt("att-wrong", root.id, "2026-12-24T01:00:00.000Z", {
    correct: false,
  });
  const correctAttempt = makeAttempt("att-correct", root.id, "2026-12-24T02:00:00.000Z", {
    correct: true,
  });
  const articles: TransferArticle[] = [
    { id: "a-root", title: "元記事", savedAt: "2026-12-24T00:00:00.000Z", summary: "元の記事。" },
    { id: "a-new", title: "新しい記事", savedAt: "2026-12-23T00:00:00.000Z", summary: "利益は500万円だった。" },
    { id: "a-old", title: "古い記事", savedAt: "2026-12-21T00:00:00.000Z", summary: "売上は1000億円だった。" },
  ];
  const transferQuestion = choiceQuiz("資料から確実に言えることはどれか。", "data_reading");

  function okResponse(candidateId = "c2", question: unknown = transferQuestion): Response {
    return new Response(JSON.stringify({ candidateId, question, fromCache: false }), {
      status: 200,
    });
  }

  it("最新が正解なら元問題を返しfetchもsaveChildも呼ばない", async () => {
    const fetchImpl = vi.fn();
    const saveChild = vi.fn(async () => {});
    const result = await resolveReviewQuiz(root, {
      quizzes: [root],
      attempts: [wrongAttempt, correctAttempt],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild,
    });
    expect(result.quiz).toBe(root);
    expect(result.usedTransfer).toBe(false);
    expect(result.fallbackReason).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(saveChild).not.toHaveBeenCalled();
  });

  it("未試行なら元問題を返しfetchしない", async () => {
    const fetchImpl = vi.fn();
    const result = await resolveReviewQuiz(root, {
      quizzes: [root],
      attempts: [],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild: async () => {},
    });
    expect(result.quiz).toBe(root);
    expect(result.usedTransfer).toBe(false);
    expect(result.fallbackReason).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("objectiveでないルートはそのまま返す", async () => {
    const legacy: QuizEntry = {
      id: "legacy",
      articleId: "a-root",
      type: "short",
      question: "旧問題",
      answer: "答え",
    };
    const fetchImpl = vi.fn();
    const result = await resolveReviewQuiz(legacy, {
      quizzes: [legacy],
      attempts: [wrongAttempt],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild: async () => {},
    });
    expect(result.quiz).toBe(legacy);
    expect(result.usedTransfer).toBe(false);
    expect(result.fallbackReason).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("既存子があれば未解答を優先して返しfetchもsaveChildも呼ばない", async () => {
    const child = makeRoot("child", "a-new", choiceQuiz("子問題はどれか。", "data_reading"), {
      parentQuizId: root.id,
      origin: "transfer",
    });
    const fetchImpl = vi.fn();
    const saveChild = vi.fn(async () => {});
    const result = await resolveReviewQuiz(root, {
      quizzes: [root, child],
      attempts: [wrongAttempt],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild,
    });
    expect(result.quiz).toBe(child);
    expect(result.usedTransfer).toBe(true);
    expect(result.fallbackReason).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(saveChild).not.toHaveBeenCalled();
  });

  it("既存問題を複製してorigin=reuseの子を保存しfetchしない", async () => {
    const reusablePayload = choiceQuiz("別記事の既存問題はどれか。", "data_reading");
    const reusable = makeRoot("reusable", "a-old", reusablePayload);
    const fetchImpl = vi.fn();
    const saveChild = vi.fn(async () => {});
    const result = await resolveReviewQuiz(root, {
      quizzes: [root, reusable],
      attempts: [wrongAttempt],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(saveChild).toHaveBeenCalledTimes(1);
    const saved = result.quiz;
    expect(saveChild).toHaveBeenCalledWith(saved);
    expect(saved.articleId).toBe("a-old");
    expect(saved.parentQuizId).toBe(root.id);
    expect(saved.origin).toBe("reuse");
    expect(saved.type).toBe("objective");
    expect(saved.payload).toEqual(reusablePayload);
    expect(saved.answer).toBe(formatCorrectAnswer(reusablePayload));
    expect(saved.skill).toBe(skillForFormat(reusablePayload.format));
    expect(result.usedTransfer).toBe(true);
    expect(result.fallbackReason).toBeNull();
  });

  it("候補あり＋API成功でorigin=transferの子を保存しcandidateIdから記事IDを対応付ける", async () => {
    const fetchImpl = vi.fn(async () => okResponse("c2", transferQuestion));
    const saveChild = vi.fn(async () => {});
    const result = await resolveReviewQuiz(root, {
      quizzes: [root],
      attempts: [wrongAttempt],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/analyze/transfer");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toEqual({
      format: "data_reading",
      sourceQuestion: root.question,
      candidates: [
        { id: "c1", text: "利益は500万円だった。" },
        { id: "c2", text: "売上は1000億円だった。" },
      ],
    });

    const saved = result.quiz;
    expect(saveChild).toHaveBeenCalledTimes(1);
    expect(saveChild).toHaveBeenCalledWith(saved);
    expect(saved.origin).toBe("transfer");
    expect(saved.parentQuizId).toBe(root.id);
    // c2 は a-old に対応する
    expect(saved.articleId).toBe("a-old");
    expect(saved.payload).toEqual(transferQuestion);
    expect(saved.answer).toBe(formatCorrectAnswer(transferQuestion));
    expect(result.usedTransfer).toBe(true);
    expect(result.fallbackReason).toBeNull();
  });

  it("payload.formatを正とし、古いトップレベルformatが残っていてもpayload.formatでリクエストする", async () => {
    const staleRoot = makeRoot("root-stale", "a-root", rootPayload, {
      format: "key_point",
    });
    const staleAttempt = makeAttempt(
      "att-wrong-stale",
      staleRoot.id,
      "2026-12-24T01:00:00.000Z",
      { correct: false },
    );
    const fetchImpl = vi.fn(async () => okResponse("c2", transferQuestion));
    const saveChild = vi.fn(async () => {});
    const result = await resolveReviewQuiz(staleRoot, {
      quizzes: [staleRoot],
      attempts: [staleAttempt],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.format).toBe("data_reading");
    expect(result.usedTransfer).toBe(true);
    expect(result.quiz.format).toBe("data_reading");
    expect(result.fallbackReason).toBeNull();
  });

  it("candidateId=c1なら新しい記事のIDへ対応付ける", async () => {
    const fetchImpl = vi.fn(async () => okResponse("c1", transferQuestion));
    const saveChild = vi.fn(async () => {});
    const result = await resolveReviewQuiz(root, {
      quizzes: [root],
      attempts: [wrongAttempt],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild,
    });
    expect(result.quiz.articleId).toBe("a-new");
    expect(result.usedTransfer).toBe(true);
    expect(result.fallbackReason).toBeNull();
  });

  it("候補がなければ元問題と設計書のフォールバック文言を返しfetchしない", async () => {
    const fetchImpl = vi.fn();
    const saveChild = vi.fn(async () => {});
    const result = await resolveReviewQuiz(root, {
      quizzes: [root],
      attempts: [wrongAttempt],
      articles: [articles[0]],
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild,
    });
    expect(result.quiz).toBe(root);
    expect(result.usedTransfer).toBe(false);
    expect(result.fallbackReason).toBe(
      "別記事の類題を用意できないため、元の問題で復習します",
    );
    expect(result.fallbackReason).toBe(TRANSFER_FALLBACK_REASON);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(saveChild).not.toHaveBeenCalled();
  });

  it("API失敗・応答不正（スキーマ不一致/形式不一致/candidateId不明）は元問題とフォールバック文言を返す", async () => {
    const failedCases: (() => Promise<Response>)[] = [
      async () => {
        throw new Error("network down");
      },
      async () => new Response(JSON.stringify({ message: "確認できない" }), { status: 502 }),
      async () => okResponse("c2", { mode: "choice", format: "data_reading" }),
      async () => okResponse("c2", choiceQuiz("形式違い", "key_point")),
      async () => okResponse("c9", transferQuestion),
      async () => new Response("not json", { status: 200 }),
    ];
    for (const impl of failedCases) {
      const fetchImpl = vi.fn(impl);
      const saveChild = vi.fn(async () => {});
      const result = await resolveReviewQuiz(root, {
        quizzes: [root],
        attempts: [wrongAttempt],
        articles,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        saveChild,
      });
      expect(result.quiz).toBe(root);
      expect(result.usedTransfer).toBe(false);
      expect(result.fallbackReason).toBe(TRANSFER_FALLBACK_REASON);
      expect(saveChild).not.toHaveBeenCalled();
    }
  });

  it("保存に失敗した場合も元問題とフォールバック文言を返す", async () => {
    const fetchImpl = vi.fn(async () => okResponse("c2", transferQuestion));
    const saveChild = vi.fn(async () => {
      throw new Error("db error");
    });
    const result = await resolveReviewQuiz(root, {
      quizzes: [root],
      attempts: [wrongAttempt],
      articles,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      saveChild,
    });
    expect(result.quiz).toBe(root);
    expect(result.usedTransfer).toBe(false);
    expect(result.fallbackReason).toBe(TRANSFER_FALLBACK_REASON);
  });
});
