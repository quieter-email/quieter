import { sendInboundMailNotice } from "@quieter/auth/email";
import { getBillingBudget } from "@quieter/billing/budget";
import {
  getAccountBillingEntitlement,
  getAccountSubscriptionRecord,
  getOrganizationBillingOwnerId,
} from "@quieter/billing/entitlements";
import { PLAN_LIMITS } from "@quieter/billing/plans";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { activeMailDomainReceiptRoute } from "@quieter/database/mail-domain-state";
import { activeAgentInbox } from "@quieter/database/mailbox-ownership";
import {
  agentInbox,
  billingCreditUsageEvent,
  inboundMailPause,
  mailbox,
  mailDomain,
  managedMailMessage,
  member,
  organization,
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
const UNPAID_HARD_STOP_MICRO_CENTS = 50 * DOLLAR_MICRO_CENTS;
/** Less than a cent left counts as an empty balance. */
const EMPTY_BUDGET_MICRO_CENTS = DOLLAR_MICRO_CENTS / 100;

// A wrong setting or a provider fault can make every plan look ended at once.
// Past these sizes a person has to look first.
const MAX_NEW_PAUSES = 10;
const MAX_NEW_NOTICES = 25;

const REASONS = ["plan", "storage", "usage"] as const;

type Pause = typeof inboundMailPause.$inferSelect;
type Step = "finalNotice" | "notice" | "pause";
type Team = { billingOwnerChangedAt: Date | null; id: string; name: string };
type Bill = { payerUserId: string | null; teams: Team[] };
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
    return finding.unpaidMicroCents >= UNPAID_HARD_STOP_MICRO_CENTS ||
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
  for (const team of teams) {
    // oxlint-disable-next-line no-await-in-loop -- A background check should not take every database connection.
    const payerUserId = await getOrganizationBillingOwnerId(team.id);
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
      end), 0)`.mapWith(Number),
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

const getStoredMailBytes = async (payerUserId: string) => {
  const [row] = await db
    .select({
      bytes: sql`coalesce(sum(${managedMailMessage.rawSizeBytes}), 0)`.mapWith(
        Number
      ),
    })
    .from(managedMailMessage)
    .innerJoin(mailbox, eq(mailbox.id, managedMailMessage.mailboxId))
    .innerJoin(organization, eq(organization.id, mailbox.organizationId))
    .where(eq(organization.billingOwnerUserId, payerUserId));
  return row?.bytes ?? 0;
};

type Findings = Record<InboundMailPauseReason, Map<string, Finding>>;
type Inspection = { findings: Findings; unknown: InboundMailPauseReason[] };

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
      // The period ended and the renewal has not been confirmed yet.
      return { findings, unknown: [...REASONS] };
    }
    if (status === "past_due") {
      // The payment is still being retried, so the plan has not ended.
      unknown.push("plan");
    } else {
      findings.plan = new Map(bill.teams.map(({ id }) => [id, {}]));
    }
  }
  if (
    plan !== "free" &&
    input.checkStorage &&
    bill.payerUserId !== null &&
    (await getStoredMailBytes(bill.payerUserId)) >
      PLAN_LIMITS[plan].hostedStorageBytes
  ) {
    // Hosted mail cannot be deleted for good yet, so mail keeps arriving. New
    // mailboxes and large drafts are refused while the notice stands.
    findings.storage = new Map(
      bill.teams.map(({ id }) => [id, { noticeOnly: true }])
    );
  }
  if (entitlement?.hasUnlimitedAccess === true) {
    return { findings, unknown };
  }
  const unpaidMicroCents = await getUnpaidInboundMicroCents(bill, input.now);
  if (unpaidMicroCents < UNPAID_WARNING_MICRO_CENTS) {
    return { findings, unknown };
  }
  const account = entitlement?.account ?? null;
  for (const { id } of bill.teams) {
    const budget =
      account === null
        ? { authorizedCostMicroCents: 0 }
        : // oxlint-disable-next-line no-await-in-loop -- Bills this far over are rare.
          await getBillingBudget({ ...account, organizationId: id }, db);
    if (
      budget.authorizedCostMicroCents !== null &&
      budget.authorizedCostMicroCents < EMPTY_BUDGET_MICRO_CENTS
    ) {
      findings.usage.set(id, { unpaidMicroCents });
    }
  }
  return { findings, unknown };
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

const stopReceiving = async (
  organizationId: string,
  reason: InboundMailPauseReason,
  now: Date
) => {
  await db.transaction(async (transaction) => {
    for (const domain of await lockReceivingDomains(
      transaction,
      organizationId
    )) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
      if (!(await deleteMailDomainReceiptRule(domain))) {
        throw new Error("Could not stop incoming mail for a paused team.");
      }
    }
    await transaction
      .update(inboundMailPause)
      .set({ pausedAt: now })
      .where(isPause(organizationId, reason));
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
  reason: InboundMailPauseReason;
  step: Step;
  stopsAt: Date | "soon" | null;
  teams: Team[];
};

const getNoticeDate = (
  step: Step,
  finding: Finding,
  pause: Pause | undefined,
  now: Date
) => {
  if (step === "pause" || finding.noticeOnly === true) {
    return null;
  }
  if (finding.unpaidMicroCents !== undefined) {
    return "soon";
  }
  return step === "finalNotice" && pause !== undefined
    ? getStopDate(pause, now)
    : new Date(now.getTime() + GRACE_MS);
};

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
      // A new payer has not seen the notice that the previous one got.
      const isForPreviousPayer =
        stored?.pausedAt === null &&
        team.billingOwnerChangedAt !== null &&
        stored.noticeSentAt < team.billingOwnerChangedAt;
      const pause = isForPreviousPayer ? undefined : stored;
      const step = nextInboundPauseStep(pause, finding, now);
      if (step === null) {
        continue;
      }
      const stopsAt = getNoticeDate(step, finding, pause, now);
      // One email names one date, so teams that stop on other days get their own.
      const day =
        stopsAt instanceof Date ? stopsAt.toISOString().slice(0, 10) : stopsAt;
      const key = `${reason}:${step}:${day}`;
      const change = changes.get(key) ?? {
        bill,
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
  if (recipients.length === 0) {
    throw new Error("No one can receive the notice about incoming mail.");
  }
  for (const { email } of recipients) {
    // oxlint-disable-next-line no-await-in-loop -- A team has very few owners.
    await sendInboundMailNotice({
      email,
      reason,
      stopsAt,
      teamNames: teams.map(({ name }) => name),
    });
  }
};

const applyChange = async (change: Change, now: Date) => {
  const { reason, step, teams } = change;
  const teamIds = teams.map(({ id }) => id);
  if (step === "pause") {
    for (const { id } of teams) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
      await stopReceiving(id, reason, now);
    }
    await notify(change);
    return;
  }
  await notify(change);
  if (step === "finalNotice") {
    await db
      .update(inboundMailPause)
      .set({ finalNoticeSentAt: now })
      .where(
        and(
          inArray(inboundMailPause.organizationId, teamIds),
          eq(inboundMailPause.reason, reason)
        )
      );
    return;
  }
  await db
    .insert(inboundMailPause)
    .values(
      teamIds.map((organizationId) => ({
        noticeSentAt: now,
        organizationId,
        reason,
      }))
    )
    .onConflictDoUpdate({
      set: { finalNoticeSentAt: null, noticeSentAt: now },
      setWhere: isNull(inboundMailPause.pausedAt),
      target: [inboundMailPause.organizationId, inboundMailPause.reason],
    });
};

/**
 * Stops incoming mail for teams that no longer pay for it, after telling them.
 * Mail that already arrived stays readable. Receiving starts again by itself on
 * the next run once the plan or balance is in order. Storage over the plan only
 * gets a notice.
 */
export const enforceInboundMailLimits = async (input: {
  checkStorage: boolean;
  now?: Date;
}) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    return;
  }
  const now = input.now ?? new Date();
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
      for (const { id } of bill.teams) {
        for (const reason of REASONS) {
          const pause = pauses.get(`${id}:${reason}`);
          if (
            pause !== undefined &&
            !unknown.includes(reason) &&
            !findings[reason].has(id)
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
  const countTeams = (pausing: boolean) =>
    changes
      .filter(({ step }) => (step === "pause") === pausing)
      .reduce((total, { teams }) => total + teams.length, 0);
  const allowPauses = countTeams(true) <= MAX_NEW_PAUSES;
  const allowNotices = countTeams(false) <= MAX_NEW_NOTICES;
  for (const change of changes) {
    if (change.step === "pause" ? allowPauses : allowNotices) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
      await attempt(async () => {
        await applyChange(change, now);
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
