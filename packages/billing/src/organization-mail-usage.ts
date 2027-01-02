import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  billingCreditUsageEvent,
  mailbox,
  managedMailMessage,
  organization,
  organizationMailUsageEvent,
  organizationMailUsageSettings,
  selfHostMailSpend,
  user,
} from "@quieter/database/schema";
import type { OrganizationMailUsageDirection } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, asc, eq, gte, inArray, lt, sql, sum } from "drizzle-orm";

import { getBillingBudget } from "./budget.ts";
import {
  getBillingCreditUsage,
  recordBillingCreditUsage,
  reportBillingCreditUsageEvent,
} from "./credits.ts";
import { getOrganizationBillingEntitlement } from "./entitlements.ts";
import type { BillingAccount } from "./entitlements.ts";
import { getBillSubjectId, recordUnpaidIncomingMail } from "./incoming-mail.ts";
import {
  applyManagedUsageMarkup,
  getManagedUsageRates,
  SES_INBOUND_CHUNK_BYTES,
  SES_INBOUND_CHUNK_MICROCENTS,
  SES_INBOUND_MESSAGE_MICROCENTS,
  SES_OUTBOUND_DATA_MICROCENTS_PER_GB,
  SES_OUTBOUND_MESSAGE_MICROCENTS,
} from "./ses-pricing.ts";
import {
  getCalendarUsagePeriod,
  getRecordedUsageOverview,
} from "./usage-overview.ts";

type OrganizationMailUsageEstimate = {
  attachmentSizeBytes: number;
  direction: OrganizationMailUsageDirection;
  incomingChunkCount: number;
  messageCount: number;
  messageSizeBytes: number;
  recipientCount: number;
  sesCostMicroCents: number;
};

type OrganizationMailUsageInput = OrganizationMailUsageEstimate & {
  billingAccount?: BillingAccount | null;
  /** Known together with `billingAccount`. */
  hasUnlimitedAccess?: boolean;
  metadata?: Record<string, string | number | boolean>;
  organizationId: string;
  occurredAt?: Date;
  providerMessageId: string;
};

export type OrganizationMailUsageSettings = {
  alertMilestonePercents: number[];
  monthlyOverageLimitMicroCents: number | null;
  overageEnabled: boolean;
};

export const DEFAULT_ORGANIZATION_MAIL_USAGE_SETTINGS = {
  alertMilestonePercents: [50, 80, 100],
  monthlyOverageLimitMicroCents: null,
  overageEnabled: true,
} satisfies OrganizationMailUsageSettings;

const getBillingPeriod = (start: Date | null, end: Date | null) => {
  if (start && end) {
    return { end, start };
  }

  return getCalendarUsagePeriod();
};

const getManagedUsageCostMicroCents = (sesCostUsdMicroCents: number) =>
  applyManagedUsageMarkup({
    sesCostUsdMicroCents,
  });

export const normalizeOrganizationMailAlertMilestones = (
  milestones: number[]
) =>
  [
    ...new Set(
      milestones
        .map((milestone) => Math.round(milestone))
        .filter((milestone) => milestone > 0 && milestone <= 100)
    ),
  ].toSorted((left, right) => left - right);

export const getOrganizationMailUsageSettings = async (
  organizationId: string,
  client: Pick<typeof db, "select"> = db
): Promise<OrganizationMailUsageSettings & { revision: string | null }> => {
  const [settings] = await client
    .select({
      alertMilestonePercents:
        organizationMailUsageSettings.alertMilestonePercents,
      monthlyOverageLimitMicroCents:
        organizationMailUsageSettings.monthlyOverageLimitMicroCents,
      overageEnabled: organizationMailUsageSettings.overageEnabled,
      revision: organizationMailUsageSettings.updatedAt,
    })
    .from(organizationMailUsageSettings)
    .where(eq(organizationMailUsageSettings.organizationId, organizationId))
    .limit(1);

  const normalized = normalizeOrganizationMailAlertMilestones(
    settings?.alertMilestonePercents ?? []
  );

  return {
    alertMilestonePercents:
      normalized.length > 0
        ? normalized
        : DEFAULT_ORGANIZATION_MAIL_USAGE_SETTINGS.alertMilestonePercents,
    monthlyOverageLimitMicroCents:
      settings?.monthlyOverageLimitMicroCents ??
      DEFAULT_ORGANIZATION_MAIL_USAGE_SETTINGS.monthlyOverageLimitMicroCents,
    overageEnabled:
      settings?.overageEnabled ??
      DEFAULT_ORGANIZATION_MAIL_USAGE_SETTINGS.overageEnabled,
    revision: settings?.revision.toISOString() ?? null,
  };
};

/** What a team may use of the added credits. */
const getTeamCap = (settings: OrganizationMailUsageSettings) =>
  settings.overageEnabled
    ? (settings.monthlyOverageLimitMicroCents ?? Infinity)
    : 0;

export const updateOrganizationMailUsageSettings = async (input: {
  actorUserId: string;
  alertMilestonePercents?: number[];
  organizationId: string;
  spending?: {
    expectedRevision: string | null;
    monthlyOverageLimitMicroCents?: number | null;
    overageEnabled?: boolean;
  };
}) => {
  await db.transaction(async (transaction) => {
    const [team] = await transaction
      .select({ billingOwnerUserId: organization.billingOwnerUserId })
      .from(organization)
      .where(eq(organization.id, input.organizationId))
      .for("update");
    const current = await getOrganizationMailUsageSettings(
      input.organizationId,
      transaction
    );
    if (
      input.spending !== undefined &&
      input.spending.expectedRevision !== current.revision
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "Team spending limits changed. Review the latest settings and try again.",
      });
    }
    const now = new Date(
      Math.max(
        Date.now(),
        current.revision === null ? 0 : Date.parse(current.revision) + 1
      )
    );
    const settings = {
      alertMilestonePercents:
        input.alertMilestonePercents === undefined
          ? current.alertMilestonePercents
          : normalizeOrganizationMailAlertMilestones(
              input.alertMilestonePercents
            ),
      monthlyOverageLimitMicroCents:
        input.spending?.monthlyOverageLimitMicroCents === undefined
          ? current.monthlyOverageLimitMicroCents
          : input.spending.monthlyOverageLimitMicroCents,
      overageEnabled: input.spending?.overageEnabled ?? current.overageEnabled,
      updatedAt: now,
    };
    if (
      getTeamCap(settings) > getTeamCap(current) &&
      team?.billingOwnerUserId !== input.actorUserId
    ) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Only the billing owner can let a team use more of the added credits.",
      });
    }
    await transaction
      .insert(organizationMailUsageSettings)
      .values({
        ...settings,
        createdAt: now,
        organizationId: input.organizationId,
      })
      .onConflictDoUpdate({
        set: settings,
        target: organizationMailUsageSettings.organizationId,
      });
  });
};

export const estimateOutboundOrganizationMailUsage = (input: {
  attachmentSizeBytes: number;
  bcc?: string[];
  cc?: string[];
  /** The whole message as it is sent, with headers and attachments. */
  messageSizeBytes: number;
  to: string[];
}): OrganizationMailUsageEstimate => {
  const recipientCount = new Set([
    ...(input.to ?? []),
    ...(input.cc ?? []),
    ...(input.bcc ?? []),
  ]).size;
  // SES bills one message per recipient, and the size of each of them.
  const dataCostMicroCents =
    ((input.messageSizeBytes * recipientCount) / 1_073_741_824) *
    SES_OUTBOUND_DATA_MICROCENTS_PER_GB;

  return {
    attachmentSizeBytes: input.attachmentSizeBytes,
    direction: "outbound",
    incomingChunkCount: 0,
    messageCount: recipientCount,
    messageSizeBytes: input.messageSizeBytes,
    recipientCount,
    sesCostMicroCents: Math.ceil(
      recipientCount * SES_OUTBOUND_MESSAGE_MICROCENTS + dataCostMicroCents
    ),
  };
};

export const estimateInboundOrganizationMailUsage = (input: {
  messageSizeBytes: number;
  recipientCount: number;
}): OrganizationMailUsageEstimate => {
  const incomingChunkCount =
    input.messageSizeBytes > 0
      ? Math.floor(input.messageSizeBytes / SES_INBOUND_CHUNK_BYTES)
      : 0;
  const incomingDataCostMicroCents =
    (input.messageSizeBytes / SES_INBOUND_CHUNK_BYTES) *
    SES_INBOUND_CHUNK_MICROCENTS;

  return {
    attachmentSizeBytes: 0,
    direction: "inbound",
    incomingChunkCount,
    messageCount: 1,
    messageSizeBytes: input.messageSizeBytes,
    recipientCount: input.recipientCount,
    sesCostMicroCents: Math.ceil(
      SES_INBOUND_MESSAGE_MICROCENTS + incomingDataCostMicroCents
    ),
  };
};

const mailSpendLimitError = () =>
  new ORPCError("FORBIDDEN", {
    data: { reason: "mail_spend_limit", sendNotStarted: true },
    message: "This installation has reached its monthly mail spending limit.",
  });

// Old accepted sends and receipt retries can outlive a change of profile.
const canBillMail = () =>
  serverEnv.QUIETER_SELF_HOSTED !== true ||
  serverEnv.QUIETER_SELF_HOST_BUSINESS === true;

// One row per installation month, independent of customer balances and markup.
// Inbound mail has already incurred its cost, so only refuse new submissions.
export const recordSelfHostMailSpend = async (
  transaction: DatabaseTransaction,
  usage: Pick<OrganizationMailUsageEstimate, "direction" | "sesCostMicroCents">,
  occurredAt: Date
) => {
  if (serverEnv.QUIETER_SELF_HOSTED !== true) {
    return;
  }
  const { direction, sesCostMicroCents } = usage;
  const limit =
    (serverEnv.QUIETER_SELF_HOST_MONTHLY_MAIL_CENTS ?? 0) * 1_000_000;
  if (
    direction === "outbound" &&
    (!Number.isSafeInteger(limit) ||
      sesCostMicroCents <= 0 ||
      sesCostMicroCents > limit)
  ) {
    throw mailSpendLimitError();
  }
  const total = sql`${selfHostMailSpend.sesCostMicroCents} + ${sesCostMicroCents}`;
  const [recorded] = await transaction
    .insert(selfHostMailSpend)
    .values({
      periodStart: getCalendarUsagePeriod(occurredAt).start,
      sesCostMicroCents,
    })
    .onConflictDoUpdate({
      set: { sesCostMicroCents: total },
      setWhere:
        direction === "outbound" ? sql`${total} <= ${limit}` : undefined,
      target: selfHostMailSpend.periodStart,
    })
    .returning({ periodStart: selfHostMailSpend.periodStart });
  if (recorded === undefined) {
    throw mailSpendLimitError();
  }
};

const getPeriodUsageMicroCents = async (input: {
  end: Date;
  organizationId: string;
  start: Date;
}) => {
  const [usage] = await db
    .select({
      billableCostMicroCents:
        sql`coalesce(${sum(organizationMailUsageEvent.billableCostMicroCents)}, 0)`.mapWith(
          Number
        ),
      sesCostMicroCents:
        sql`coalesce(${sum(organizationMailUsageEvent.sesCostMicroCents)}, 0)`.mapWith(
          Number
        ),
    })
    .from(organizationMailUsageEvent)
    .where(
      and(
        eq(organizationMailUsageEvent.organizationId, input.organizationId),
        gte(organizationMailUsageEvent.createdAt, input.start),
        lt(organizationMailUsageEvent.createdAt, input.end)
      )
    )
    .limit(1);

  return {
    billableCostMicroCents: usage?.billableCostMicroCents ?? 0,
    sesCostMicroCents: usage?.sesCostMicroCents ?? 0,
  };
};

/** Marks mail received while the payer had unlimited access. Nobody owes it. */
export const UNLIMITED_ACCESS_METADATA = "unlimitedAccess";

export const recordOrganizationMailUsage = async (
  input: OrganizationMailUsageInput,
  transaction?: DatabaseTransaction
) => {
  const database = transaction ?? db;
  const entitlement =
    input.billingAccount === undefined
      ? await getOrganizationBillingEntitlement({
          feature: "organizationMail",
          organizationId: input.organizationId,
        })
      : {
          account: input.billingAccount,
          hasUnlimitedAccess: input.hasUnlimitedAccess === true,
        };
  const now = input.occurredAt ?? new Date();
  const dedupeKey = `${input.direction}:${input.organizationId}:${input.providerMessageId}`;
  const customerCostMicroCents = getManagedUsageCostMicroCents(
    input.sesCostMicroCents
  );
  const [insertedUsageEvent] = await database
    .insert(organizationMailUsageEvent)
    .values({
      attachmentSizeBytes: input.attachmentSizeBytes,
      billableCostMicroCents: 0,
      createdAt: now,
      dedupeKey,
      direction: input.direction,
      id: crypto.randomUUID(),
      includedSesCostMicroCents: customerCostMicroCents,
      incomingChunkCount: input.incomingChunkCount,
      messageCount: input.messageCount,
      messageSizeBytes: input.messageSizeBytes,
      metadata: entitlement.hasUnlimitedAccess
        ? { ...input.metadata, [UNLIMITED_ACCESS_METADATA]: true }
        : (input.metadata ?? {}),
      organizationId: input.organizationId,
      provider: "ses",
      providerMessageId: input.providerMessageId,
      recipientCount: input.recipientCount,
      sesCostMicroCents: input.sesCostMicroCents,
    })
    .onConflictDoNothing({ target: organizationMailUsageEvent.dedupeKey })
    .returning({
      id: organizationMailUsageEvent.id,
    });
  let usageEvent = insertedUsageEvent;
  if (usageEvent === undefined) {
    const existingUsageEvents = await database
      .select({ id: organizationMailUsageEvent.id })
      .from(organizationMailUsageEvent)
      .where(eq(organizationMailUsageEvent.dedupeKey, dedupeKey))
      .limit(1);
    const [existingUsageEvent] = existingUsageEvents;
    usageEvent = existingUsageEvent;
  }

  if (usageEvent === undefined) {
    throw new Error("Could not persist team mail usage.");
  }

  let creditUsage: Awaited<ReturnType<typeof recordBillingCreditUsage>> | null =
    null;
  if (entitlement.account !== null && canBillMail()) {
    creditUsage = await recordBillingCreditUsage(
      {
        account: entitlement.account,
        category: "mail",
        costMicroCents: customerCostMicroCents,
        createdAt: now,
        dedupeKey: `mail:${dedupeKey}`,
        metadata: {
          direction: input.direction,
          organizationId: input.organizationId,
          providerMessageId: input.providerMessageId,
        },
      },
      transaction
    );
  }
  const billableCostMicroCents = creditUsage?.billableCostMicroCents ?? 0;

  await database
    .update(organizationMailUsageEvent)
    .set({
      billableCostMicroCents,
      includedSesCostMicroCents: Math.max(
        0,
        (creditUsage?.chargeableCostMicroCents ?? customerCostMicroCents) -
          billableCostMicroCents
      ),
      polarEventReportedAt: creditUsage?.polarEventReportedAt ?? null,
    })
    .where(eq(organizationMailUsageEvent.id, usageEvent.id));

  if (
    transaction === undefined &&
    input.billingAccount !== undefined &&
    creditUsage !== null &&
    creditUsage.billableCostMicroCents > 0 &&
    creditUsage.polarEventDeferredReason === null &&
    creditUsage.polarEventReportedAt === null
  ) {
    throw new Error(
      "Mail usage is stored but its billing report is still pending."
    );
  }
  return usageEvent;
};

export const getOrganizationMailUsageOverview = async (
  organizationId: string,
  requesterUserId: string
) => {
  const entitlement = await getOrganizationBillingEntitlement({
    feature: "organizationMail",
    organizationId,
  });
  const period = getBillingPeriod(
    entitlement.account?.currentPeriodStart ?? null,
    entitlement.account?.currentPeriodEnd ?? null
  );
  const recordedUsage = entitlement.hasUnlimitedAccess
    ? getRecordedUsageOverview({ organizationId }, period)
    : null;
  const [settings, mailUsage, creditUsage, budget] = await Promise.all([
    getOrganizationMailUsageSettings(organizationId),
    getPeriodUsageMicroCents({
      end: period.end,
      organizationId,
      start: period.start,
    }),
    entitlement.account
      ? getBillingCreditUsage(entitlement.account)
      : recordedUsage,
    entitlement.account?.billingOwnerUserId === requesterUserId
      ? getBillingBudget(entitlement.account, db)
      : null,
  ]);
  const creditAmountMicroCents =
    (entitlement.account?.creditAmountCents ?? 0) * 1_000_000;
  const organizationUsage = creditUsage?.organizations.find(
    (item) => item.organizationId === organizationId
  );

  return {
    canRaiseLimits: entitlement.account?.billingOwnerUserId === requesterUserId,
    hasAccess: entitlement.hasAccess,
    hasUnlimitedAccess: entitlement.hasUnlimitedAccess,
    includedSesUsageMicroCents: creditAmountMicroCents,
    managedUsageRates: getManagedUsageRates(),
    period,
    remainingIncludedSesUsageMicroCents:
      budget?.includedRemainingMicroCents ?? null,
    settings,
    usage: {
      beyondPlanMicroCents: organizationUsage?.beyondPlanMicroCents ?? 0,
      breakdown: organizationUsage?.breakdown ?? [],
      sesCostMicroCents:
        organizationUsage?.costMicroCents ??
        getManagedUsageCostMicroCents(mailUsage.sesCostMicroCents),
    },
  };
};

export const recordInboundOrganizationMailUsage = async (input: {
  mailboxIds: string[];
  messageSizeBytes: number;
  providerMessageId: string;
  receivedAt: Date;
  hasVerifiedReceiptTime: boolean;
}) => {
  const recordedTeams = async (database: Pick<typeof db, "select">) => {
    const events = await database
      .select({ organizationId: organizationMailUsageEvent.organizationId })
      .from(organizationMailUsageEvent)
      .where(
        and(
          eq(organizationMailUsageEvent.direction, "inbound"),
          eq(
            organizationMailUsageEvent.providerMessageId,
            input.providerMessageId
          )
        )
      );
    return new Set(events.map(({ organizationId }) => organizationId));
  };
  // One email can arrive once for each group of domains, so another team may
  // have been charged for it already.
  const alreadyRecorded = await recordedTeams(db);
  const deliveries =
    input.mailboxIds.length === 0
      ? []
      : await db
          .select({
            headers: managedMailMessage.headers,
            organizationId: mailbox.organizationId,
          })
          .from(managedMailMessage)
          .innerJoin(mailbox, eq(mailbox.id, managedMailMessage.mailboxId))
          .where(
            and(
              inArray(managedMailMessage.mailboxId, input.mailboxIds),
              eq(managedMailMessage.direction, "inbound"),
              eq(managedMailMessage.providerMessageId, input.providerMessageId)
            )
          );
  const recipients = new Map<string, Set<string>>();
  for (const delivery of deliveries) {
    if (
      delivery.organizationId === null ||
      alreadyRecorded.has(delivery.organizationId)
    ) {
      continue;
    }
    const addresses =
      recipients.get(delivery.organizationId) ?? new Set<string>();
    for (const header of delivery.headers) {
      if (header.source === "envelope") {
        addresses.add(header.value);
      }
    }
    recipients.set(delivery.organizationId, addresses);
  }
  const organizations = await Promise.all(
    [...recipients].map(async ([organizationId, addresses]) => {
      const entitlement = await getOrganizationBillingEntitlement({
        feature: "organizationMail",
        organizationId,
      });
      return {
        account: input.hasVerifiedReceiptTime ? entitlement.account : null,
        addresses,
        hasUnlimitedAccess: entitlement.hasUnlimitedAccess,
        isUnpaid:
          entitlement.account === null && !entitlement.hasUnlimitedAccess,
        organizationId,
      };
    })
  );
  const payerIds = [
    ...new Set(
      organizations.flatMap(({ account }) =>
        account?.billingOwnerUserId === undefined
          ? []
          : [account.billingOwnerUserId]
      )
    ),
  ];
  const reports = await db.transaction(async (transaction) => {
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["inbound-mail-usage", input.providerMessageId])}, 0))`
    );
    const recorded = await recordedTeams(transaction);
    const unrecorded = organizations.filter(
      ({ organizationId }) => !recorded.has(organizationId)
    );
    if (unrecorded.length > 0) {
      if (payerIds.length > 0) {
        await transaction
          .select({ id: user.id })
          .from(user)
          .where(inArray(user.id, payerIds))
          .orderBy(asc(user.id))
          .for("no key update");
      }
      const teams = await transaction
        .select({
          billingOwnerChangedAt: organization.billingOwnerChangedAt,
          billingOwnerUserId: organization.billingOwnerUserId,
          id: organization.id,
          updatedAt: organization.updatedAt,
        })
        .from(organization)
        .where(
          inArray(
            organization.id,
            unrecorded.map(({ organizationId }) => organizationId)
          )
        )
        .orderBy(asc(organization.id))
        .for("no key update");
      const targets = new Map(
        unrecorded.map((target) => [target.organizationId, target])
      );
      for (const team of teams) {
        const target = targets.get(team.id);
        if (target === undefined) {
          continue;
        }
        const { account, addresses, hasUnlimitedAccess, isUnpaid } = target;
        const recordedOwnerSince = team.billingOwnerChangedAt ?? team.updatedAt;
        const originalAccount =
          account !== null &&
          account.billingOwnerUserId === team.billingOwnerUserId &&
          recordedOwnerSince !== null &&
          recordedOwnerSince <= input.receivedAt &&
          account.currentPeriodStart <= input.receivedAt &&
          account.currentPeriodEnd > input.receivedAt
            ? account
            : null;
        const usage = estimateInboundOrganizationMailUsage({
          messageSizeBytes: input.messageSizeBytes,
          recipientCount: addresses.size,
        });
        await recordOrganizationMailUsage(
          {
            ...usage,
            billingAccount: originalAccount,
            hasUnlimitedAccess,
            metadata: { recipients: [...addresses].join(",") },
            occurredAt: input.receivedAt,
            organizationId: team.id,
            providerMessageId: input.providerMessageId,
          },
          transaction
        );
        if (isUnpaid) {
          // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
          await recordUnpaidIncomingMail(transaction, {
            sesCostMicroCents: usage.sesCostMicroCents,
            subjectId: getBillSubjectId(team),
          });
        }
      }
      // The provider ID lock covers replays and deliveries to multiple teams.
      if (recorded.size === 0 && teams.length > 0) {
        await recordSelfHostMailSpend(
          transaction,
          estimateInboundOrganizationMailUsage({
            messageSizeBytes: input.messageSizeBytes,
            recipientCount: 1,
          }),
          input.hasVerifiedReceiptTime ? input.receivedAt : new Date()
        );
      }
    }
    if (!canBillMail()) {
      return [];
    }
    return await transaction
      .select({
        eventId: billingCreditUsageEvent.id,
        mailUsageId: organizationMailUsageEvent.id,
      })
      .from(organizationMailUsageEvent)
      .innerJoin(
        billingCreditUsageEvent,
        eq(
          billingCreditUsageEvent.dedupeKey,
          sql`'mail:' || ${organizationMailUsageEvent.dedupeKey}`
        )
      )
      .where(
        and(
          eq(organizationMailUsageEvent.direction, "inbound"),
          eq(
            organizationMailUsageEvent.providerMessageId,
            input.providerMessageId
          )
        )
      );
  });
  for (const { eventId, mailUsageId } of reports) {
    try {
      const result = await reportBillingCreditUsageEvent(eventId);
      if (result.polarEventReportedAt !== null) {
        await db
          .update(organizationMailUsageEvent)
          .set({ polarEventReportedAt: result.polarEventReportedAt })
          .where(eq(organizationMailUsageEvent.id, mailUsageId));
      }
    } catch (error) {
      reportError(error, { operation: "billing:report-inbound-mail-usage" });
    }
  }
};
