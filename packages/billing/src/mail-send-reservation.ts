import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { organizationMailSendIdempotency } from "@quieter/database/schema";
import type {
  MailSendSnapshot,
  ManagedMailRawObjectProvider,
} from "@quieter/database/schema";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  assertBillingMoney,
  calculateBillingLiability,
  getBillingBudget,
} from "./budget.ts";
import { lockBillingAccount } from "./credits.ts";
import { getOrganizationBillingEntitlement } from "./entitlements.ts";
import { estimateOutboundOrganizationMailUsage } from "./organization-mail-usage.ts";
import { applyManagedUsageMarkup } from "./ses-pricing.ts";

export const reserveOrganizationMailSend = async (input: {
  id: string;
  idempotencyKey: string;
  messageHeaderId: string;
  organizationId: string;
  rawObject: {
    bucket: string;
    key: string;
    provider: ManagedMailRawObjectProvider;
  };
  /** Set when the message was already stored for an earlier attempt. */
  isReusedObject?: boolean;
  requestHash: string;
  snapshot: MailSendSnapshot;
}) => {
  const entitlement = await getOrganizationBillingEntitlement({
    feature: "organizationMail",
    organizationId: input.organizationId,
  });
  const estimate = estimateOutboundOrganizationMailUsage({
    attachmentSizeBytes: input.snapshot.attachments.reduce(
      (size, attachment) => size + attachment.size,
      0
    ),
    bcc: input.snapshot.bcc,
    cc: input.snapshot.cc,
    messageSizeBytes: input.snapshot.rawSizeBytes,
    to: input.snapshot.to,
  });
  const estimatedCostMicroCents = applyManagedUsageMarkup({
    sesCostUsdMicroCents: estimate.sesCostMicroCents,
  });
  assertBillingMoney(estimatedCostMicroCents);
  return await db.transaction(async (tx) => {
    await lockBillingAccount(
      entitlement.account ?? {
        organizationId: input.organizationId,
      },
      tx,
      { admission: true }
    );
    const [existing] = await tx
      .select()
      .from(organizationMailSendIdempotency)
      .where(
        and(
          eq(
            organizationMailSendIdempotency.organizationId,
            input.organizationId
          ),
          eq(
            organizationMailSendIdempotency.idempotencyKey,
            input.idempotencyKey
          )
        )
      )
      .limit(1);
    if (
      existing === undefined &&
      input.snapshot.kind === "mailbox" &&
      input.snapshot.mailboxId !== undefined &&
      input.snapshot.draftId !== undefined &&
      input.snapshot.draftUpdatedAt !== undefined
    ) {
      const [boundSend] = await tx
        .select()
        .from(organizationMailSendIdempotency)
        .where(
          and(
            eq(
              organizationMailSendIdempotency.organizationId,
              input.organizationId
            ),
            sql`${organizationMailSendIdempotency.snapshot}->>'mailboxId' = ${input.snapshot.mailboxId}`,
            sql`${organizationMailSendIdempotency.snapshot}->>'draftId' = ${input.snapshot.draftId}`,
            sql`${organizationMailSendIdempotency.snapshot}->>'draftUpdatedAt' = ${input.snapshot.draftUpdatedAt}`,
            inArray(organizationMailSendIdempotency.status, [
              "prepared",
              "submitting",
              "unknown",
              "accepted",
              "completed",
            ])
          )
        )
        .limit(1);
      if (boundSend !== undefined) {
        return boundSend;
      }
    }
    if (
      existing !== undefined &&
      ((existing.status !== "rejected" && existing.status !== "prepared") ||
        existing.requestHash !== input.requestHash)
    ) {
      return existing;
    }
    if (!entitlement.hasAccess) {
      throw new ORPCError("FORBIDDEN", {
        data: { reason: "plan_paused" },
        message: "Team mail requires Managed billing.",
      });
    }
    const { account } = entitlement;
    let isPlanOnly = false;
    let topUpReservedMicroCents = 0;
    if (!entitlement.hasUnlimitedAccess) {
      if (account === null) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "The team's billing account is unavailable.",
        });
      }
      const budget = await getBillingBudget(account, tx, {
        mailSendId: existing?.id,
      });
      ({ isPlanOnly } = budget);
      topUpReservedMicroCents = Math.max(
        0,
        estimatedCostMicroCents - budget.includedRemainingMicroCents
      );
      const liability = calculateBillingLiability({
        ...budget,
        costMicroCents: estimatedCostMicroCents,
      });
      if (
        liability.chargeableCostMicroCents < estimatedCostMicroCents &&
        budget.pendingMicroCents > 0
      ) {
        const settledLiability = calculateBillingLiability({
          ...budget,
          authorizedCostMicroCents: null,
          costMicroCents: estimatedCostMicroCents,
          includedRemainingMicroCents:
            budget.settledIncludedRemainingMicroCents,
          topUpRemainingMicroCents: budget.settledTopUpRemainingMicroCents,
        });
        if (
          settledLiability.chargeableCostMicroCents >= estimatedCostMicroCents
        ) {
          throw new ORPCError("CONFLICT", {
            data: {
              reason: "billing_contention",
              retryableSendAdmission: true,
              sendNotStarted: true,
            },
            message:
              "Pending usage is holding the credits needed for this send. Retry with the same idempotency key.",
          });
        }
      }
      if (liability.chargeableCostMicroCents < estimatedCostMicroCents) {
        throw new ORPCError("FORBIDDEN", {
          data: { reason: "insufficient_credit" },
          message:
            "The usage balance is used up. The billing owner can add credits in Settings.",
        });
      }
    }

    const now = new Date();
    // A refused send gave up its stored message. The new one has its own details.
    const isStoredAgain =
      existing === undefined || existing.rawObjectKey === null;
    if (isStoredAgain && input.isReusedObject === true) {
      // Another attempt was refused in the meantime and deletes that object.
      throw new ORPCError("CONFLICT", {
        message:
          "This send is already being processed. Retry with the same request.",
      });
    }
    const snapshot = {
      ...(isStoredAgain
        ? input.snapshot
        : (existing.snapshot ?? input.snapshot)),
      billingAccount:
        entitlement.hasUnlimitedAccess || account === null
          ? null
          : {
              ...account,
              authorizedCostMicroCents: estimatedCostMicroCents,
              currentPeriodEnd: account.currentPeriodEnd.toISOString(),
              currentPeriodStart: account.currentPeriodStart.toISOString(),
              includedOnly: isPlanOnly ? true : undefined,
              topUpReservedMicroCents,
            },
    };
    if (existing !== undefined) {
      const [retried] = await tx
        .update(organizationMailSendIdempotency)
        .set({
          attemptedAt: null,
          billingUserId: account?.billingOwnerUserId ?? null,
          createdAt: now,
          estimatedCostMicroCents,
          failureMessage: null,
          messageHeaderId: isStoredAgain
            ? input.messageHeaderId
            : existing.messageHeaderId,
          rawObjectBucket: isStoredAgain
            ? input.rawObject.bucket
            : existing.rawObjectBucket,
          rawObjectKey: isStoredAgain
            ? input.rawObject.key
            : existing.rawObjectKey,
          rawObjectProvider: isStoredAgain
            ? input.rawObject.provider
            : existing.rawObjectProvider,
          snapshot,
          status: "prepared",
          updatedAt: now,
        })
        .where(
          and(
            eq(organizationMailSendIdempotency.id, existing.id),
            eq(organizationMailSendIdempotency.status, existing.status),
            eq(
              organizationMailSendIdempotency.requestHash,
              existing.requestHash
            ),
            sql`${organizationMailSendIdempotency.rawObjectKey} is not distinct from ${existing.rawObjectKey}`
          )
        )
        .returning();
      if (retried === undefined) {
        throw new ORPCError("CONFLICT", {
          message: "This send is no longer available.",
        });
      }
      return retried;
    }
    const [created] = await tx
      .insert(organizationMailSendIdempotency)
      .values({
        billingUserId: account?.billingOwnerUserId ?? null,
        createdAt: now,
        estimatedCostMicroCents,
        id: input.id,
        idempotencyKey: input.idempotencyKey,
        messageHeaderId: input.messageHeaderId,
        organizationId: input.organizationId,
        rawObjectBucket: input.rawObject.bucket,
        rawObjectKey: input.rawObject.key,
        rawObjectProvider: input.rawObject.provider,
        requestHash: input.requestHash,
        snapshot,
        status: "prepared",
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (created === undefined) {
      throw new ORPCError("CONFLICT", {
        message:
          "This send is already being processed. Retry with the same request.",
      });
    }
    return created;
  });
};
