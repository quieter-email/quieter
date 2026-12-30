import type * as DatabaseClientModule from "@quieter/database/client";
import type { billingSubscription } from "@quieter/database/schema";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import {
  getPeriodCreditCents,
  syncBillingSubscription,
} from "../src/subscription-sync";
import type { BillingPolarSubscription } from "../src/subscription-sync";

const mocks = vi.hoisted(() => ({
  deploymentEnvironment: "production" as "production" | "local",
  emptyRows: vi.fn<() => Promise<never[]>>(),
  upsert: vi.fn<() => Promise<void>>(),
  values: vi.fn<
    (input: typeof billingSubscription.$inferInsert) => {
      onConflictDoUpdate: () => Promise<void>;
    }
  >(),
}));

vi.mock(import("@quieter/env/server"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      get QUIETER_DEPLOYMENT_ENV() {
        return mocks.deploymentEnvironment;
      },
    },
  };
});

// This fake implements only the database operations exercised by the test.
// oxlint-disable-next-line vitest/prefer-import-in-mock
vi.mock("@quieter/database/client", async (importOriginal) => {
  const actual = await importOriginal<typeof DatabaseClientModule>();
  return {
    ...actual,
    db: {
      transaction: async (
        run: (transaction: {
          insert: () => { values: typeof mocks.values };
          select: () => {
            from: () => {
              where: () => {
                limit: () => Promise<never[]>;
                for: () => Promise<never[]>;
              };
            };
          };
        }) => Promise<unknown>
      ) =>
        await run({
          insert: () => ({ values: mocks.values }),
          select: () => ({
            from: () => ({
              where: () => ({
                for: mocks.emptyRows,
                limit: mocks.emptyRows,
              }),
            }),
          }),
        }),
    },
  };
});

const subscriptionSchema = z.custom<BillingPolarSubscription>(
  (value) => typeof value === "object" && value !== null && "id" in value
);

const subscription = subscriptionSchema.parse({
  amount: 0,
  cancel_at_period_end: false,
  created_at: "2026-08-01T00:00:00.000Z",
  current_period_end: "2026-10-01T00:00:00.000Z",
  current_period_start: "2026-09-01T00:00:00.000Z",
  customer_id: "customer-a",
  id: "subscription-a",
  metadata: {
    quieterOrganizationId: "team-a",
    quieterProduct: "managed",
    quieterUserId: "user-a",
  },
  modified_at: "2026-09-01T00:00:00.000Z",
  product: { metadata: {} },
  product_id: "product-a",
  status: "active",
});

describe("subscription synchronization", () => {
  beforeEach(() => {
    mocks.deploymentEnvironment = "production";
    vi.clearAllMocks();
    mocks.emptyRows.mockResolvedValue([]);
    mocks.values.mockReturnValue({ onConflictDoUpdate: mocks.upsert });
  });

  test("ignores development subscriptions in a deployed environment", async () => {
    await expect(
      syncBillingSubscription({
        ...subscription,
        metadata: { ...subscription.metadata, quieterEnvironment: "local" },
      })
    ).resolves.toMatchObject({ ignored: true, synced: true });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  test("ignores another deployment's subscription in local development", async () => {
    mocks.deploymentEnvironment = "local";
    await expect(syncBillingSubscription(subscription)).resolves.toMatchObject({
      ignored: true,
      synced: true,
    });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  test("applies a subscription explicitly created by local development", async () => {
    mocks.deploymentEnvironment = "local";
    await expect(
      syncBillingSubscription({
        ...subscription,
        metadata: { ...subscription.metadata, quieterEnvironment: "local" },
      })
    ).resolves.toStrictEqual({ synced: true });
    expect(mocks.values).toHaveBeenCalledOnce();
  });

  test("renews the billing period for a zero-amount subscription", async () => {
    await expect(syncBillingSubscription(subscription)).resolves.toStrictEqual({
      synced: true,
    });
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        currentPeriodEnd: new Date(subscription.current_period_end),
        currentPeriodStart: new Date(subscription.current_period_start),
        status: "active",
      })
    );
  });

  test("dates an unmodified creation event so it cannot overwrite a later cancellation", async () => {
    await syncBillingSubscription({ ...subscription, modified_at: null });
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        providerModifiedAt: new Date(subscription.created_at),
      })
    );
  });

  test("does not apply a subscription without team ownership metadata", async () => {
    await expect(
      syncBillingSubscription({
        ...subscription,
        metadata: { quieterProduct: "managed", quieterUserId: "user-a" },
      })
    ).resolves.toStrictEqual({ synced: false });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});

describe("included balance after a plan change", () => {
  const periodStart = new Date("2026-06-01T00:00:00Z");
  const period = { periodEnd: new Date("2026-07-01T00:00:00Z"), periodStart };
  const managed = {
    currentPeriodStart: periodStart,
    periodCreditAmountCents: 1000,
    plan: "managed" as const,
    providerModifiedAt: periodStart,
  };

  test("a late upgrade adds only the rest of the period, and replays add nothing", () => {
    const upgrade = {
      ...period,
      changedAt: new Date("2026-06-28T00:00:00Z"),
      previous: managed,
      product: "pro" as const,
    };
    const credit = getPeriodCreditCents(upgrade);
    expect(credit).toBe(1100);
    const previous = {
      ...managed,
      periodCreditAmountCents: credit,
      plan: "pro" as const,
      providerModifiedAt: upgrade.changedAt,
    };
    expect(getPeriodCreditCents({ ...upgrade, previous })).toBe(1100);

    const delayed = { ...upgrade, changedAt: new Date("2026-06-16T00:00:00Z") };
    expect(getPeriodCreditCents({ ...delayed, previous })).toBe(1500);
    const later = { ...upgrade, changedAt: new Date("2026-06-29T00:00:00Z") };
    expect(getPeriodCreditCents({ ...later, previous })).toBe(1100);
  });

  test("switching back and forth never grants more than one upgrade", () => {
    let previous: Parameters<typeof getPeriodCreditCents>[0]["previous"] =
      managed;
    for (const [day, product] of [
      ["11", "pro"],
      ["12", "managed"],
      ["13", "pro"],
      ["14", "managed"],
      ["15", "pro"],
    ] as const) {
      const changedAt = new Date(`2026-06-${day}T00:00:00Z`);
      previous = {
        currentPeriodStart: periodStart,
        periodCreditAmountCents: getPeriodCreditCents({
          ...period,
          changedAt,
          previous,
          product,
        }),
        plan: product,
        providerModifiedAt: changedAt,
      };
    }
    expect(previous.periodCreditAmountCents).toBe(1667);
  });

  test("a new period starts with the full balance of the plan", () => {
    expect(
      getPeriodCreditCents({
        changedAt: new Date("2026-07-20T00:00:00Z"),
        periodEnd: new Date("2026-08-01T00:00:00Z"),
        periodStart: period.periodEnd,
        previous: managed,
        product: "pro",
      })
    ).toBe(2000);
  });
});
