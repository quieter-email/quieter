import { describe, expect, test } from "vite-plus/test";

import { runAiCreditRecovery } from "../src/ai-credit-recovery.ts";
import { createPolarCreditUsageEvent } from "../src/credits.ts";

const request = {
  confirmation: "incorrect",
  evidence: "incident:provider-export",
  expectedSnapshot: "a".repeat(64),
  mode: "resolve",
  operator: "github-run:123:operator",
  organizationId: "synthetic-team",
  reason: "confirmed-provider-charge",
  reservationId: "11111111-1111-4111-8111-111111111111",
  resolution: { costUsd: 0.01, kind: "actual-cost" },
};

describe("AI credit recovery command boundary", () => {
  test("rejects missing exact confirmation before database access", async () => {
    await expect(runAiCreditRecovery(request)).rejects.toThrow(/confirmation/u);
  });

  test("retains recovery evidence locally when preparing external billing reports", () => {
    const createdAt = new Date("2026-08-05T12:00:00Z");
    const event = createPolarCreditUsageEvent({
      account: { externalCustomerId: "synthetic-team" },
      billableCostMicroCents: 1_000_000,
      category: "ai",
      costMicroCents: 2_500_000,
      createdAt,
      eventId: "synthetic-event",
      metadata: {
        recoveryEvidence: "private-incident:123",
        recoveryOperator: "github-run:123:operator",
        usageKind: "aiChat",
      },
    });
    expect(event).toMatchObject({
      externalCustomerId: "synthetic-team",
      externalId: "credit-usage:synthetic-event",
      metadata: {
        billableCostCents: 1,
        credits: 2.5,
        totalCostCents: 2.5,
        usageKind: "aiChat",
      },
      timestamp: createdAt,
    });
    expect(JSON.stringify(event)).not.toContain("private-incident");
    expect(JSON.stringify(event)).not.toContain("github-run");
  });
});
