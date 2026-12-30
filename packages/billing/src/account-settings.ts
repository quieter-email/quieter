import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import {
  billingAccountSettings,
  organization,
  member,
  user,
} from "@quieter/database/schema";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { getMaximumOverageCents } from "./budget.ts";
import { assertCanFundTeam } from "./plan-capacity.ts";

export const getAccountUsageSettings = async (
  userId: string,
  client: Pick<typeof db, "select"> = db
) => {
  const [settings] = await client
    .select({
      monthlyOverageLimitMicroCents:
        billingAccountSettings.monthlyOverageLimitMicroCents,
      overageEnabled: billingAccountSettings.overageEnabled,
    })
    .from(billingAccountSettings)
    .where(eq(billingAccountSettings.userId, userId))
    .limit(1);
  return (
    settings ?? { monthlyOverageLimitMicroCents: null, overageEnabled: false }
  );
};

export const updateAccountUsageSettings = async (input: {
  monthlyOverageLimitMicroCents: number | null;
  overageEnabled: boolean;
  userId: string;
}) => {
  await db.transaction(async (transaction) => {
    await transaction
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, input.userId))
      .for("update");
    if (input.overageEnabled) {
      const maximumCents = await getMaximumOverageCents(
        input.userId,
        transaction
      );
      if (
        input.monthlyOverageLimitMicroCents === null ||
        input.monthlyOverageLimitMicroCents > maximumCents * 1_000_000
      ) {
        throw new ORPCError("BAD_REQUEST", {
          message: `Choose a monthly overage limit of up to $${maximumCents / 100}.`,
        });
      }
    }
    await transaction
      .insert(billingAccountSettings)
      .values({
        monthlyOverageLimitMicroCents: input.monthlyOverageLimitMicroCents,
        overageEnabled: input.overageEnabled,
        updatedAt: new Date(),
        userId: input.userId,
      })
      .onConflictDoUpdate({
        set: {
          monthlyOverageLimitMicroCents: input.monthlyOverageLimitMicroCents,
          overageEnabled: input.overageEnabled,
          updatedAt: new Date(),
        },
        target: billingAccountSettings.userId,
      });
  });
};

export const takeOverOrganizationBilling = async (input: {
  organizationId: string;
  userId: string;
}) =>
  await db.transaction(async (transaction) => {
    const [observed] = await transaction
      .select({ billingOwnerUserId: organization.billingOwnerUserId })
      .from(organization)
      .where(eq(organization.id, input.organizationId));
    const payerIds = [
      ...new Set([
        input.userId,
        ...(observed?.billingOwnerUserId ? [observed.billingOwnerUserId] : []),
      ]),
    ].toSorted();
    const payers = await transaction
      .select({ id: user.id })
      .from(user)
      .where(inArray(user.id, payerIds))
      .orderBy(asc(user.id))
      .for("update");
    if (!payers.some((payer) => payer.id === input.userId)) {
      throw new ORPCError("FORBIDDEN");
    }
    const settings = await transaction
      .select()
      .from(billingAccountSettings)
      .where(inArray(billingAccountSettings.userId, payerIds));
    const [team] = await transaction
      .select()
      .from(organization)
      .where(eq(organization.id, input.organizationId))
      .for("update");
    if (
      team === undefined ||
      team.billingOwnerUserId !== observed?.billingOwnerUserId
    ) {
      throw new ORPCError("CONFLICT", {
        message: "Billing changed. Reload and try again.",
      });
    }
    if (
      team.billingDeletionRequestedAt !== null ||
      settings.some((setting) => setting.deletionRequestedAt !== null)
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Billing cannot change while an account or team is closing.",
      });
    }
    const [membership] = await transaction
      .select({ id: member.id })
      .from(member)
      .where(
        and(
          eq(member.organizationId, input.organizationId),
          eq(member.userId, input.userId),
          sql`'owner' = any(string_to_array(${member.role}, ','))`
        )
      );
    if (membership === undefined) {
      throw new ORPCError("FORBIDDEN", {
        message: "Only a team owner can take over billing.",
      });
    }
    if (team.billingOwnerUserId === input.userId) {
      return { transferred: true };
    }
    await assertCanFundTeam(transaction, input);
    // Each payer gets their own notices, so payers cannot alternate. A refused
    // takeover rolls back and does not count.
    const { allowed } = await consumeRateLimit(
      {
        key: `billing:takeover:${input.organizationId}`,
        limit: 3,
        windowMs: 86_400_000,
      },
      transaction
    );
    if (!allowed) {
      throw new ORPCError("TOO_MANY_REQUESTS", {
        message:
          "This team's billing changed several times today. Try again tomorrow.",
      });
    }
    const now = new Date();
    await transaction
      .update(organization)
      .set({
        billingOwnerChangedAt: now,
        billingOwnerUserId: input.userId,
        updatedAt: now,
      })
      .where(eq(organization.id, input.organizationId));
    return { transferred: true };
  });
