import {
  sendInboundMailNotice,
  UndeliverableAuthMailError,
} from "@quieter/auth/email";
import { getBillingBudget } from "@quieter/billing/budget";
import {
  getAccountBillingEntitlement,
  getAccountSubscriptionRecord,
  getOrganizationBillingOwnerId,
} from "@quieter/billing/entitlements";
import type { BillingAccount } from "@quieter/billing/entitlements";
import { UNLIMITED_ACCESS_METADATA } from "@quieter/billing/organization-mail-usage";
import { lockTeamBill } from "@quieter/billing/plan-capacity";
import { PLAN_LIMITS } from "@quieter/billing/plans";
import type { BillingPlan } from "@quieter/billing/plans";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { activeMailDomainReceiptRoute } from "@quieter/database/mail-domain-state";
import { activeAgentInbox } from "@quieter/database/mailbox-ownership";
import {
  agentInbox,
  billingCreditUsageEvent,
  billingEntitlementOverride,
  billingSubscription,
  inboundMailPause,
  mailbox,
  mailDomain,
  managedMailMessage,
  member,
  organization,
  organizationApiMailMessage,
  organizationMailUsageEvent,
  user,
} from "@quieter/database/schema";
import type { InboundMailPauseReason } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";

import {
  storedApiTextBytes,
  storedTextBytes,
} from "../managed-mail/messages/stored-text";
import { isInboundMailPaused } from "./inbound-pause-state";
import { lockMailDomain } from "./ownership";
import { deleteMailDomainReceiptRule, ensureReceiptRule } from "./service";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const GRACE_MS = 30 * DAY_MS;
const FINAL_NOTICE_AFTER_MS = 23 * DAY_MS;
const FINAL_NOTICE_LEAD_MS = 5 * DAY_MS;

const DOLLAR_MICRO_CENTS = 100_000_000;
const UNPAID_WARNING_MICRO_CENTS = 5 * DOLLAR_MICRO_CENTS;
const UNPAID_PAUSE_MICRO_CENTS = 10 * DOLLAR_MICRO_CENTS;
/** A flood this large stops on the next run, without the usual hour. */
const UNPAID_FLOOD_MICRO_CENTS = 25 * DOLLAR_MICRO_CENTS;
/** Less than a cent left counts as an empty balance. */
const EMPTY_BUDGET_MICRO_CENTS = DOLLAR_MICRO_CENTS / 100;

// A wrong setting or a provider fault can make every plan look ended at once.
// When this many bills change in one run, a person has to look first. Unpaid
// volume is measured from received mail, so it always stops.
const MAX_ENDED_PLANS = 10;
const MAX_NOTIFIED_BILLS = 25;

const REASONS = ["plan", "storage", "usage"] as const;

type Pause = typeof inboundMailPause.$inferSelect;
type Step = "finalNotice" | "notice" | "pause";
type Team = { billingOwnerChangedAt: Date | null; id: string; name: string };
type Bill = { payerUserId: string | null; teams: Team[] };
type Clock = () => Date;
type Finding = { noticeOnly?: boolean; unpaidMicroCents?: number };

const getStopDate = (pause: Pick<Pause, "noticeSentAt">, finalNoticeAt: Date) =>
  new Date(
    Math.max(
      pause.noticeSentAt.getTime() + GRACE_MS,
      finalNoticeAt.getTime() + FINAL_NOTICE_LEAD_MS
    )
  );

/** What happens next to one team that is over a limit or has no plan. */
export const nextInboundPauseStep = (
  pause:
    | Pick<Pause, "finalNoticeSentAt" | "noticeSentAt" | "pausedAt">
    | undefined,
  finding: Finding,
  now: Date
): Step | null => {
  if (pause === undefined) {
    return "notice";
  }
  if (pause.pausedAt !== null || finding.noticeOnly === true) {
    return null;
  }
  const noticeAge = now.getTime() - pause.noticeSentAt.getTime();
  if (finding.unpaidMicroCents !== undefined) {
    return finding.unpaidMicroCents >= UNPAID_FLOOD_MICRO_CENTS ||
      (finding.unpaidMicroCents >= UNPAID_PAUSE_MICRO_CENTS &&
        noticeAge >= HOUR_MS)
      ? "pause"
      : null;
  }
  if (pause.finalNoticeSentAt === null) {
    return noticeAge >= FINAL_NOTICE_AFTER_MS ? "finalNotice" : null;
  }
  return now >= getStopDate(pause, pause.finalNoticeSentAt) ? "pause" : null;
};

const listReceivingBills = async (): Promise<Bill[]> => {
  const teams = await db
    .select({
      billingOwnerChangedAt: organization.billingOwnerChangedAt,
      billingOwnerUserId: organization.billingOwnerUserId,
      id: organization.id,
      name: organization.name,
    })
    .from(organization)
    .where(
      and(
        isNull(organization.billingDeletionRequestedAt),
        or(
          exists(
            db
              .select({ id: mailDomain.id })
              .from(mailDomain)
              .where(
                and(
                  eq(mailDomain.organizationId, organization.id),
                  activeMailDomainReceiptRoute
                )
              )
          ),
          exists(
            db
              .select({ id: agentInbox.id })
              .from(agentInbox)
              .where(
                and(
                  eq(agentInbox.organizationId, organization.id),
                  activeAgentInbox,
                  isNotNull(agentInbox.mailboxId)
                )
              )
          ),
          exists(
            db
              .select({ reason: inboundMailPause.reason })
              .from(inboundMailPause)
              .where(eq(inboundMailPause.organizationId, organization.id))
          )
        )
      )
    )
    .orderBy(asc(organization.id));
  const bills = new Map<string, Bill>();
  for (const { billingOwnerUserId, ...team } of teams) {
    // oxlint-disable-next-line no-await-in-loop -- A background check should not take every database connection.
    const payerUserId = await getOrganizationBillingOwnerId(team.id);
    if (payerUserId !== null && payerUserId !== billingOwnerUserId) {
      // Taken over a moment ago. The next run sees the new payer and its date.
      continue;
    }
    const key = payerUserId ?? `team:${team.id}`;
    const bill = bills.get(key) ?? { payerUserId, teams: [] };
    bill.teams.push(team);
    bills.set(key, bill);
  }
  return [...bills.values()];
};

/**
 * Received mail from the last 30 days that no balance or extra usage paid for.
 * It stays with whoever paid for the team at the time, so taking over a team
 * does not take over its debt.
 */
const getUnpaidInboundMicroCents = async (bill: Bill, now: Date) => {
  const nobodyPaid = and(
    isNull(billingCreditUsageEvent.userId),
    inArray(
      organizationMailUsageEvent.organizationId,
      bill.teams.map(({ id }) => id)
    ),
    or(
      isNull(organization.billingOwnerChangedAt),
      gte(
        organizationMailUsageEvent.createdAt,
        organization.billingOwnerChangedAt
      )
    )
  );
  const [row] = await db
    .select({
      total: sql`coalesce(sum(case
        when ${billingCreditUsageEvent.id} is null
          then ${organizationMailUsageEvent.includedSesCostMicroCents}
        else ${billingCreditUsageEvent.costMicroCents} -
          coalesce(${billingCreditUsageEvent.chargeableCostMicroCents}, ${billingCreditUsageEvent.costMicroCents})
      end) filter (where ${organizationMailUsageEvent.metadata} ->> ${UNLIMITED_ACCESS_METADATA} is null), 0)`.mapWith(
        Number
      ),
    })
    .from(organizationMailUsageEvent)
    .leftJoin(
      billingCreditUsageEvent,
      eq(
        billingCreditUsageEvent.dedupeKey,
        sql`'mail:' || ${organizationMailUsageEvent.dedupeKey}`
      )
    )
    .leftJoin(
      organization,
      eq(organization.id, organizationMailUsageEvent.organizationId)
    )
    .where(
      and(
        bill.payerUserId === null
          ? nobodyPaid
          : or(
              eq(billingCreditUsageEvent.userId, bill.payerUserId),
              nobodyPaid
            ),
        eq(organizationMailUsageEvent.direction, "inbound"),
        gte(
          organizationMailUsageEvent.createdAt,
          new Date(now.getTime() - 30 * DAY_MS)
        )
      )
    );
  return row?.total ?? 0;
};

/**
 * One stored file counts once. It can belong to several messages, for example
 * mail to several mailboxes, a copy, or an API email shown in a mailbox. Each of
 * them stores the text again, so every one after the first counts its text.
 * `deletable` leaves out files of API email, which nobody can delete.
 */
const getStoredMailBytes = async (
  payerUserId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const hosted = database
    .select({
      bytes: managedMailMessage.rawSizeBytes,
      isApi: sql<boolean>`false`.as("isApi"),
      object:
        sql<string>`coalesce(${managedMailMessage.rawObjectKey}, ${managedMailMessage.id})`.as(
          "object"
        ),
      text: storedTextBytes.as("text"),
    })
    .from(managedMailMessage)
    .innerJoin(mailbox, eq(mailbox.id, managedMailMessage.mailboxId))
    .innerJoin(organization, eq(organization.id, mailbox.organizationId))
    .where(eq(organization.billingOwnerUserId, payerUserId));
  const sent = database
    .select({
      bytes: organizationApiMailMessage.rawSizeBytes,
      isApi: sql<boolean>`true`.as("isApi"),
      object:
        sql<string>`coalesce(${organizationApiMailMessage.rawObjectKey}, ${organizationApiMailMessage.id})`.as(
          "object"
        ),
      text: storedApiTextBytes.as("text"),
    })
    .from(organizationApiMailMessage)
    .innerJoin(
      organization,
      eq(organization.id, organizationApiMailMessage.organizationId)
    )
    .where(eq(organization.billingOwnerUserId, payerUserId));
  const stored = unionAll(hosted, sent).as("stored");
  const files = database
    .select({
      bytes:
        sql<number>`coalesce(max(${stored.bytes}), 0) + sum(${stored.text}) - max(${stored.text})`.as(
          "bytes"
        ),
      isApi: sql<boolean>`bool_or(${stored.isApi})`.as("isApi"),
    })
    .from(stored)
    .groupBy(stored.object)
    .as("files");
  const [row] = await database
    .select({
      deletable:
        sql`coalesce(sum(${files.bytes}) filter (where not ${files.isApi}), 0)`.mapWith(
          Number
        ),
      total: sql`coalesce(sum(${files.bytes}), 0)`.mapWith(Number),
    })
    .from(files);
  return row ?? { deletable: 0, total: 0 };
};

type Findings = Record<InboundMailPauseReason, Map<string, Finding>>;
type Inspection = {
  account: BillingAccount | null;
  findings: Findings;
  plan: BillingPlan;
  unknown: InboundMailPauseReason[];
};

const isBalanceEmpty = async (
  account: BillingAccount | null,
  organizationId: string,
  database: Pick<typeof db, "select">
) => {
  if (account === null) {
    return true;
  }
  // Running requests only hold credits, so they must not stop paid mail.
  const budget = await getBillingBudget(
    { ...account, organizationId },
    database
  );
  return (
    budget.settledIncludedRemainingMicroCents +
      budget.settledTopUpRemainingMicroCents <
    EMPTY_BUDGET_MICRO_CENTS
  );
};

const inspectBill = async (
  bill: Bill,
  input: { checkStorage: boolean; now: Date }
): Promise<Inspection> => {
  // Throws while the billing provider cannot confirm the plan, so an outage
  // there never counts as an ended plan.
  const entitlement =
    bill.payerUserId === null
      ? null
      : await getAccountBillingEntitlement(bill.payerUserId);
  const account = entitlement?.account ?? null;
  const plan = entitlement?.product ?? "free";
  const findings: Findings = {
    plan: new Map(),
    storage: new Map(),
    usage: new Map(),
  };
  const unknown: InboundMailPauseReason[] = input.checkStorage
    ? []
    : ["storage"];
  if (plan === "free") {
    const subscription =
      bill.payerUserId === null
        ? null
        : await getAccountSubscriptionRecord(bill.payerUserId, {
            storedOnly: true,
          });
    const status = subscription?.status;
    if (status === "active" || status === "trialing") {
      // The period ended and the renewal has not been confirmed yet. Only a
      // flood is acted on, because a stalled renewal must not leave it running.
      const unpaidMicroCents = await getUnpaidInboundMicroCents(
        bill,
        input.now
      );
      if (unpaidMicroCents < UNPAID_FLOOD_MICRO_CENTS) {
        return { account, findings, plan, unknown: [...REASONS] };
      }
      findings.usage = new Map(
        bill.teams.map(({ id }) => [id, { unpaidMicroCents }])
      );
      return { account, findings, plan, unknown: ["plan", "storage"] };
    }
    if (status === "past_due") {
      // The payment is still being retried, so the plan has not ended.
      unknown.push("plan");
    } else {
      findings.plan = new Map(bill.teams.map(({ id }) => [id, {}]));
    }
  }
  if (plan !== "free" && input.checkStorage && bill.payerUserId !== null) {
    const stored = await getStoredMailBytes(bill.payerUserId);
    const limit = PLAN_LIMITS[plan].hostedStorageBytes;
    if (stored.total > limit) {
      // API email cannot be deleted. Mail only stops for a payer who can get
      // back under the limit by deleting hosted mail.
      const noticeOnly = stored.deletable <= limit;
      findings.storage = new Map(
        bill.teams.map(({ id }) => [id, { noticeOnly }])
      );
    }
  }
  if (entitlement?.hasUnlimitedAccess === true) {
    return { account, findings, plan, unknown };
  }
  const unpaidMicroCents = await getUnpaidInboundMicroCents(bill, input.now);
  if (unpaidMicroCents < UNPAID_WARNING_MICRO_CENTS) {
    return { account, findings, plan, unknown };
  }
  for (const { id } of bill.teams) {
    // oxlint-disable-next-line no-await-in-loop -- Bills this far over are rare.
    if (await isBalanceEmpty(account, id, db)) {
      findings.usage.set(id, { unpaidMicroCents });
    }
  }
  return { account, findings, plan, unknown };
};

const listNoticeRecipients = async (bill: Bill) =>
  bill.payerUserId === null
    ? await db
        .selectDistinct({ email: user.email })
        .from(member)
        .innerJoin(user, eq(user.id, member.userId))
        .where(
          and(
            inArray(
              member.organizationId,
              bill.teams.map(({ id }) => id)
            ),
            sql`'owner' = any(string_to_array(${member.role}, ','))`
          )
        )
    : await db
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, bill.payerUserId));

const lockReceivingDomains = async (
  transaction: DatabaseTransaction,
  organizationId: string
) => {
  const domains = await transaction
    .select({ domain: mailDomain.domain })
    .from(mailDomain)
    .where(
      and(
        eq(mailDomain.organizationId, organizationId),
        activeMailDomainReceiptRoute
      )
    )
    .orderBy(asc(mailDomain.domain));
  for (const { domain } of domains) {
    // oxlint-disable-next-line no-await-in-loop -- Locks are always taken in the same order.
    await lockMailDomain(domain, transaction);
  }
  return domains.map(({ domain }) => domain);
};

const isPause = (organizationId: string, reason: InboundMailPauseReason) =>
  and(
    eq(inboundMailPause.organizationId, organizationId),
    eq(inboundMailPause.reason, reason)
  );

/**
 * Everything stored about the payer's plan and billing period. It changes with a
 * renewal, an upgrade or granted access, but not with a repeated check.
 */
const readPlanState = async (
  payerUserId: string | null,
  database: Pick<typeof db, "select">
) => {
  if (payerUserId === null) {
    return "";
  }
  const subscriptions = await database
    .select({
      creditAmountCents: billingSubscription.periodCreditAmountCents,
      id: billingSubscription.id,
      periodEnd: billingSubscription.currentPeriodEnd,
      periodStart: billingSubscription.currentPeriodStart,
      plan: billingSubscription.plan,
      status: billingSubscription.status,
    })
    .from(billingSubscription)
    .where(eq(billingSubscription.userId, payerUserId))
    .orderBy(asc(billingSubscription.id));
  const overrides = await database
    .select({
      expiresAt: billingEntitlementOverride.expiresAt,
      id: billingEntitlementOverride.id,
      plan: billingEntitlementOverride.plan,
      revokedAt: billingEntitlementOverride.revokedAt,
    })
    .from(billingEntitlementOverride)
    .where(eq(billingEntitlementOverride.userId, payerUserId))
    .orderBy(asc(billingEntitlementOverride.id));
  return JSON.stringify({ overrides, subscriptions });
};

/** A new payer has not seen the notice that the previous one got. */
const isForPreviousPayer = (
  team: Pick<Team, "billingOwnerChangedAt">,
  pause: Pause
) =>
  team.billingOwnerChangedAt !== null &&
  pause.noticeSentAt < team.billingOwnerChangedAt;

/**
 * Looks at the bill again right before the stop. The first look can be minutes
 * old, and a renewal, a new payer or added balance since then must win.
 */
const stopReceiving = async (
  bill: Bill,
  team: Team,
  reason: InboundMailPauseReason,
  clock: Clock
) => {
  const planState = await readPlanState(bill.payerUserId, db);
  const { account, findings, plan, unknown } = await inspectBill(bill, {
    checkStorage: reason === "storage",
    now: clock(),
  });
  const finding = findings[reason].get(team.id);
  if (finding === undefined || unknown.includes(reason)) {
    return false;
  }
  return await db.transaction(async (transaction) => {
    const domains = await lockReceivingDomains(transaction, team.id);
    const payerUserId = await lockTeamBill(transaction, team.id);
    const [pause] = await transaction
      .select()
      .from(inboundMailPause)
      .where(isPause(team.id, reason));
    const [current] = await transaction
      .select({ billingOwnerChangedAt: organization.billingOwnerChangedAt })
      .from(organization)
      .where(eq(organization.id, team.id));
    if (
      current === undefined ||
      payerUserId !== bill.payerUserId ||
      (pause !== undefined && isForPreviousPayer(current, pause)) ||
      nextInboundPauseStep(pause, finding, clock()) !== "pause" ||
      // Any change since the inspection waits for the next run.
      (await readPlanState(payerUserId, transaction)) !== planState ||
      (reason === "usage" &&
        !(await isBalanceEmpty(account, team.id, transaction)))
    ) {
      return false;
    }
    if (reason === "storage" && payerUserId !== null) {
      // Someone can delete mail while this waits for the lock.
      const stored = await getStoredMailBytes(payerUserId, transaction);
      if (stored.deletable <= PLAN_LIMITS[plan].hostedStorageBytes) {
        return false;
      }
    }
    for (const domain of domains) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
      if (!(await deleteMailDomainReceiptRule(domain))) {
        throw new Error("Could not stop incoming mail for a paused team.");
      }
    }
    // Mail accepted until this moment is still delivered.
    await transaction
      .update(inboundMailPause)
      .set({ pausedAt: clock() })
      .where(isPause(team.id, reason));
    return true;
  });
};

const clearPause = async (pause: Pause) => {
  await db.transaction(async (transaction) => {
    const domains = await lockReceivingDomains(
      transaction,
      pause.organizationId
    );
    await transaction
      .delete(inboundMailPause)
      .where(isPause(pause.organizationId, pause.reason));
    if (await isInboundMailPaused(pause.organizationId, transaction)) {
      return;
    }
    // Also when nothing was recorded as stopped: an earlier attempt can have
    // removed some routes before it failed.
    for (const domain of domains) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
      await ensureReceiptRule(domain);
    }
  });
};

type Change = {
  bill: Bill;
  isFlood: boolean;
  reason: InboundMailPauseReason;
  step: Step;
  stopsAt: Date | "never" | "soon" | null;
  teams: Team[];
};

const getNoticeDate = (
  step: Step,
  finding: Finding,
  pause: Pause | undefined,
  now: Date
) => {
  if (step === "pause") {
    return null;
  }
  if (finding.noticeOnly === true) {
    return "never";
  }
  if (finding.unpaidMicroCents !== undefined) {
    return "soon";
  }
  return step === "finalNotice" && pause !== undefined
    ? getStopDate(pause, now)
    : new Date(now.getTime() + GRACE_MS);
};

/**
 * Whether a notice or stop still stands. Taking over a team does not take over
 * its debt. A notice that promised no stop does not start the wait for one.
 */
const isStillPaused = (
  team: Team,
  pause: Pause,
  finding: Finding | undefined
) =>
  finding !== undefined &&
  (finding.noticeOnly === true) === (pause.noticeOnly === true) &&
  (finding.unpaidMicroCents === undefined ||
    pause.pausedAt === null ||
    !isForPreviousPayer(team, pause));

const planChanges = (
  bill: Bill,
  findings: Findings,
  pauses: Map<string, Pause>,
  now: Date
) => {
  const changes = new Map<string, Change>();
  for (const reason of REASONS) {
    for (const team of bill.teams) {
      const finding = findings[reason].get(team.id);
      if (finding === undefined) {
        continue;
      }
      const stored = pauses.get(`${team.id}:${reason}`);
      if (stored !== undefined && !isStillPaused(team, stored, finding)) {
        continue;
      }
      const pause =
        stored?.pausedAt === null && isForPreviousPayer(team, stored)
          ? undefined
          : stored;
      const step = nextInboundPauseStep(pause, finding, now);
      if (step === null) {
        continue;
      }
      const stopsAt = getNoticeDate(step, finding, pause, now);
      // One email names one date, so teams that stop on other days get their own.
      const day =
        stopsAt instanceof Date ? stopsAt.toISOString().slice(0, 10) : stopsAt;
      const isFlood =
        (finding.unpaidMicroCents ?? 0) >= UNPAID_FLOOD_MICRO_CENTS;
      const key = `${reason}:${step}:${day}:${isFlood}`;
      const change = changes.get(key) ?? {
        bill,
        isFlood,
        reason,
        step,
        stopsAt,
        teams: [],
      };
      change.teams.push(team);
      changes.set(key, change);
    }
  }
  return [...changes.values()];
};

const notify = async ({ bill, reason, stopsAt, teams }: Change) => {
  const recipients = await listNoticeRecipients({ ...bill, teams });
  const failures: unknown[] = [];
  for (const { email } of recipients) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- A team has very few owners.
      await sendInboundMailNotice({
        email,
        reason,
        stopsAt,
        teamNames: teams.map(({ name }) => name),
      });
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length < recipients.length) {
    return;
  }
  // An address that can never receive mail must not keep a limit from working.
  // Anything else is tried again on the next run.
  const temporary = failures.find(
    (error) => !(error instanceof UndeliverableAuthMailError)
  );
  if (temporary !== undefined) {
    throw new Error("Could not send a notice about incoming mail.", {
      cause: temporary,
    });
  }
  reportError(new Error("No one could receive a notice about incoming mail."), {
    operation: "mail-domain:inbound-limits",
  });
};

const applyPause = async (change: Change, clock: Clock) => {
  const stopped: Team[] = [];
  try {
    for (const team of change.teams) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
      if (await stopReceiving(change.bill, team, change.reason, clock)) {
        stopped.push(team);
      }
    }
  } finally {
    // Also after a failure: the teams that did stop are not visited again.
    if (stopped.length > 0) {
      await notify({ ...change, teams: stopped });
    }
  }
};

const applyChange = async (change: Change, clock: Clock) => {
  const { bill, reason, step, stopsAt, teams } = change;
  if (step === "pause") {
    await applyPause(change, clock);
    return;
  }
  try {
    await notify(change);
  } catch (error) {
    if (!change.isFlood) {
      throw error;
    }
    // Email can be down for long. A flood stops on the next run even so.
    reportError(error, { operation: "mail-domain:inbound-limits" });
  }
  await db.transaction(async (transaction) => {
    // A team that changed its payer while the email went out was not told.
    const told = await transaction
      .select({ id: organization.id })
      .from(organization)
      .where(
        and(
          inArray(
            organization.id,
            teams.map(({ id }) => id)
          ),
          bill.payerUserId === null
            ? isNull(organization.billingOwnerUserId)
            : eq(organization.billingOwnerUserId, bill.payerUserId)
        )
      )
      .orderBy(asc(organization.id))
      .for("update");
    if (told.length === 0) {
      return;
    }
    const teamIds = told.map(({ id }) => id);
    // The waiting time starts when the email is out.
    const sentAt = clock();
    if (step === "finalNotice") {
      await transaction
        .update(inboundMailPause)
        .set({ finalNoticeSentAt: sentAt })
        .where(
          and(
            inArray(inboundMailPause.organizationId, teamIds),
            eq(inboundMailPause.reason, reason)
          )
        );
      return;
    }
    const noticeOnly = stopsAt === "never" ? true : null;
    await transaction
      .insert(inboundMailPause)
      .values(
        teamIds.map((organizationId) => ({
          noticeOnly,
          noticeSentAt: sentAt,
          organizationId,
          reason,
        }))
      )
      .onConflictDoUpdate({
        set: { finalNoticeSentAt: null, noticeOnly, noticeSentAt: sentAt },
        setWhere: isNull(inboundMailPause.pausedAt),
        target: [inboundMailPause.organizationId, inboundMailPause.reason],
      });
  });
};

/**
 * Stops incoming mail for teams that no longer pay for it, after telling them.
 * Mail that already arrived stays readable. Receiving starts again by itself on
 * the next run once the plan, balance or storage is in order.
 */
export const enforceInboundMailLimits = async (input: {
  checkStorage: boolean;
  clock?: Clock;
}) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    return;
  }
  const clock = input.clock ?? (() => new Date());
  const now = clock();
  const [bills, storedPauses] = await Promise.all([
    listReceivingBills(),
    db.select().from(inboundMailPause),
  ]);
  const pauses = new Map(
    storedPauses.map((pause) => [
      `${pause.organizationId}:${pause.reason}`,
      pause,
    ])
  );
  let failures = 0;
  const attempt = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      failures += 1;
      reportError(error, { operation: "mail-domain:inbound-limits" });
    }
  };

  const changes: Change[] = [];
  const resolved: Pause[] = [];
  for (const bill of bills) {
    // oxlint-disable-next-line no-await-in-loop -- One unavailable bill must not hold up the others.
    await attempt(async () => {
      const { findings, unknown } = await inspectBill(bill, {
        checkStorage: input.checkStorage,
        now,
      });
      changes.push(...planChanges(bill, findings, pauses, now));
      for (const team of bill.teams) {
        for (const reason of REASONS) {
          const pause = pauses.get(`${team.id}:${reason}`);
          if (
            pause !== undefined &&
            !unknown.includes(reason) &&
            !isStillPaused(team, pause, findings[reason].get(team.id))
          ) {
            resolved.push(pause);
          }
        }
      }
    });
  }

  for (const pause of resolved) {
    // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
    await attempt(async () => {
      await clearPause(pause);
    });
  }
  const isPausing = ({ step }: Change) => step === "pause";
  const countBills = (selected: Change[]) =>
    new Set(selected.map(({ bill }) => bill)).size;
  const checked = changes.filter(({ reason }) => reason !== "usage");
  const allowPauses = countBills(checked.filter(isPausing)) <= MAX_ENDED_PLANS;
  const allowNotices =
    countBills(checked.filter((change) => !isPausing(change))) <=
    MAX_NOTIFIED_BILLS;
  for (const change of changes) {
    if (
      change.reason === "usage" ||
      (isPausing(change) ? allowPauses : allowNotices)
    ) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
      await attempt(async () => {
        await applyChange(change, clock);
      });
    }
  }
  if (!allowPauses || !allowNotices) {
    throw new Error(
      "Too many teams would lose incoming mail at once. Check billing before raising the limit."
    );
  }
  if (failures > 0) {
    throw new Error(
      `Incoming mail limits failed for ${failures} steps. They will be retried.`
    );
  }
};
