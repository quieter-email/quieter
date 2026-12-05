import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import type { AiUsageReport } from "../src/chat-usage";
import { runStructuredGeneration } from "../src/generation";

const billing: AiBillingContext = {
  account: null,
  admittedAt: new Date(),
  groupId: "test-operation",
  kind: "team",
  organizationId: "test-team",
  usageKind: "aiChat",
};

const state = vi.hoisted(() => ({
  model: vi.fn<() => MockLanguageModelV4>(),
}));
vi.mock(import("../src/openrouter"), async (original) => ({
  ...(await original()),
  createChatModel: state.model,
}));

type Generation = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const response = (input: {
  costUsd?: number;
  empty?: boolean;
  finishReason?: Generation["finishReason"]["unified"];
  text?: string;
}): Generation => ({
  content:
    input.empty === true
      ? []
      : [{ text: input.text ?? '{"value":42}', type: "text" }],
  finishReason: {
    raw: undefined,
    unified: input.finishReason ?? (input.empty === true ? "length" : "stop"),
  },
  ...(input.costUsd === undefined
    ? {}
    : { providerMetadata: { openrouter: { usage: { cost: input.costUsd } } } }),
  usage: {
    inputTokens: { cacheRead: 3, cacheWrite: 2, noCache: 5, total: 10 },
    outputTokens: { reasoning: 2, text: 3, total: 5 },
  },
  warnings: [],
});

const generationInput = {
  maxOutputTokens: 100,
  prompt: "Return a value.",
  schema: z.object({ value: z.number() }),
  system: "Return structured output.",
};

describe("structured generation recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("recovers empty output and reports the combined billed usage once", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        response({ costUsd: 0.125, empty: true }),
        response({ costUsd: 0.25 }),
      ],
    });
    state.model.mockReturnValue(model);
    const onUsage = vi.fn<(usage: AiUsageReport) => void>();

    await expect(
      runStructuredGeneration({
        billing,
        ...generationInput,
        onUsage,
      })
    ).resolves.toMatchObject({ value: 42 });

    expect(model.doGenerateCalls).toHaveLength(2);
    expect(onUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        cacheWriteTokens: 4,
        cachedTokens: 6,
        completionTokens: 10,
        costUsd: 0.375,
        promptTokens: 20,
      })
    );
  });

  test("keeps persistent empty output visible and accounts for both attempts", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: response({ costUsd: 0.125, empty: true }),
    });
    state.model.mockReturnValue(model);
    const onUsage = vi.fn<(usage: AiUsageReport) => void>();

    await expect(
      runStructuredGeneration({
        billing,
        ...generationInput,
        onUsage,
      })
    ).rejects.toThrow(NoOutputGeneratedError);

    expect(model.doGenerateCalls).toHaveLength(2);
    expect(onUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ costUsd: 0.25, promptTokens: 20 })
    );
  });

  test("preserves unknown cost when an earlier attempt omitted it", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [response({ empty: true }), response({ costUsd: 0.25 })],
    });
    state.model.mockReturnValue(model);
    const onUsage = vi.fn<(usage: AiUsageReport) => void>();

    await runStructuredGeneration({
      billing,
      ...generationInput,
      onUsage,
    });

    expect(onUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ costUsd: undefined, promptTokens: 20 })
    );
  });

  test("does not replay schema-invalid output and retains its billed usage", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: response({ costUsd: 0.125, text: '{"value":"invalid"}' }),
    });
    state.model.mockReturnValue(model);
    const onUsage = vi.fn<(usage: AiUsageReport) => void>();

    await expect(
      runStructuredGeneration({
        billing,
        ...generationInput,
        onUsage,
      })
    ).rejects.toThrow(NoObjectGeneratedError);

    expect(model.doGenerateCalls).toHaveLength(1);
    expect(onUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ costUsd: 0.125, promptTokens: 10 })
    );
  });

  test("recovers truncated JSON and combines both billed responses", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        response({
          costUsd: 0.125,
          finishReason: "length",
          text: "Here is the JSON requested:\n```json",
        }),
        response({ costUsd: 0.25 }),
      ],
    });
    state.model.mockReturnValue(model);
    const onUsage = vi.fn<(usage: AiUsageReport) => void>();

    await expect(
      runStructuredGeneration({
        billing,
        ...generationInput,
        onUsage,
      })
    ).resolves.toMatchObject({ value: 42 });

    expect(onUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        completionTokens: 10,
        costUsd: 0.375,
        promptTokens: 20,
      })
    );
  });

  test("does not retry filtered output and retains its billed usage", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: response({
        costUsd: 0.125,
        finishReason: "content-filter",
        text: "Response unavailable",
      }),
    });
    state.model.mockReturnValue(model);
    const onUsage = vi.fn<(usage: AiUsageReport) => void>();

    await expect(
      runStructuredGeneration({
        billing,
        ...generationInput,
        onUsage,
      })
    ).rejects.toThrow(NoObjectGeneratedError);

    expect(model.doGenerateCalls).toHaveLength(1);
    expect(onUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ costUsd: 0.125, promptTokens: 10 })
    );
  });

  test("preserves the final provider error after malformed output", async () => {
    const finalError = new Error("Generation unavailable");
    const doGenerate = vi
      .fn<MockLanguageModelV4["doGenerate"]>()
      .mockResolvedValueOnce(response({ costUsd: 0.125, text: "```json" }))
      .mockRejectedValueOnce(finalError);
    const model = new MockLanguageModelV4({ doGenerate });
    state.model.mockReturnValue(model);
    const onUsage = vi.fn<(usage: AiUsageReport) => void>();

    await expect(
      runStructuredGeneration({
        billing,
        ...generationInput,
        onUsage,
      })
    ).rejects.toBe(finalError);

    expect(model.doGenerateCalls).toHaveLength(2);
    expect(onUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ costUsd: 0.125, promptTokens: 10 })
    );
  });

  test("does not replay empty output after cancellation", async () => {
    const controller = new AbortController();
    const model = new MockLanguageModelV4({
      // oxlint-disable-next-line eslint/require-await -- The SDK expects a promise-returning provider callback.
      doGenerate: async () => {
        controller.abort();
        return response({ costUsd: 0.125, empty: true });
      },
    });
    state.model.mockReturnValue(model);
    const onUsage = vi.fn<(usage: AiUsageReport) => void>();

    await expect(
      runStructuredGeneration({
        billing,
        ...generationInput,
        abortSignal: controller.signal,
        onUsage,
      })
    ).rejects.toThrow(NoOutputGeneratedError);

    expect(model.doGenerateCalls).toHaveLength(1);
    expect(onUsage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ costUsd: 0.125, promptTokens: 10 })
    );
  });
});
