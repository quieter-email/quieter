import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { classifyQuickMailAction } from "../src/mail-action-decisions";

vi.mock(import("@quieter/env/server"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    serverEnv: { ...actual.serverEnv, OPENROUTER_API_KEY: "test-key" },
  };
});

vi.mock(import("@quieter/billing/ai-reservation"), () => ({
  recordAiCreditProviderGeneration: async () => {
    await Promise.resolve();
  },
  releaseAiCreditUsage: async () => {
    await Promise.resolve();
  },
  reserveAiCreditUsage: async () => await Promise.resolve(null),
  settleAiCreditUsage: async () => {
    await Promise.resolve();
  },
}));

const billing: AiBillingContext = {
  account: null,
  admittedAt: new Date(),
  groupId: "test-operation",
  kind: "team",
  organizationId: "test-team",
  usageKind: "mailAction",
};

const respondWithDecisions = (answers: Record<string, unknown>) => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        answers,
        usage: { cost: 0.001, input_tokens: 200, output_tokens: 10 },
      })
    )
  );
};

describe("mail action decisions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("rejects an operation outside the supported quick actions", async () => {
    respondWithDecisions({
      operation: {
        choice: "forward",
        confidence: 1,
        probabilities: { forward: 1 },
        type: "choice",
      },
    });

    await expect(
      classifyQuickMailAction({
        billing,
        instruction: "Forward incoming receipts to the billing team",
      })
    ).rejects.toThrow(/invalid/u);
  });
});
