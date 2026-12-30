import { sendInboundMailNotice } from "@quieter/auth/email";
import type { InboundMailNotice } from "@quieter/auth/email";
import { getBillingBudget } from "@quieter/billing/budget";
import {
  getAccountBillingEntitlement,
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
type Team = { id: string; name: string };
type Bill = { payerUserId: string | null; teams: Team[] };
type Finding = { unpaidMicroCents?: number };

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
  if (pause.pausedAt !== null) {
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
  return noticeAge >= GRACE_MS &&
    now.getTime() - pause.finalNoticeSentAt.getTime() >= FINAL_NOTICE_LEAD_MS
    ? "pause"
    : null;
};

const listReceivingBills = async (): Promise<Bill[]> => {
  const teams = await db
    .select({ id: organization.id, name: organization.name })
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

/** Received mail from the last 30 days that no balance or extra usage paid for. */
const getUnpaidInboundMicroCents = async (teamIds: string[], now: Date) => {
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
    .where(
      and(
        inArray(organizationMailUsageEvent.organizationId, teamIds),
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

const inspectBill = async (
  bill: Bill,
  input: { checkStorage: boolean; now: Date }
): Promise<Findings> => {
  // Throws while the billing provider cannot confirm the plan, so an outage
  // there never counts as an ended plan.
  const entitlement =
    bill.payerUserId === null
      ? null
      : await getAccountBillingEntitlement(bill.payerUserId);
  const plan = entitlement?.product ?? "free";
  const everyTeam = () =>
    new Map<string, Finding>(bill.teams.map(({ id }) => [id, {}]));
  const findings: Findings = {
    plan: plan === "free" ? everyTeam() : new Map(),
    storage: new Map(),
    usage: new Map(),
  };
  if (
    plan !== "free" &&
    input.checkStorage &&
    bill.payerUserId !== null &&
    (await getStoredMailBytes(bill.payerUserId)) >
      PLAN_LIMITS[plan].hostedStorageBytes
  ) {
    findings.storage = everyTeam();
  }
  if (entitlement?.hasUnlimitedAccess === true) {
    return findings;
  }
  const unpaidMicroCents = await getUnpaidInboundMicroCents(
    bill.teams.map(({ id }) => id),
    input.now
  );
  if (unpaidMicroCents < UNPAID_WARNING_MICRO_CENTS) {
    return findings;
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
  return findings;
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
    if (
      pause.pausedAt === null ||
      (await isInboundMailPaused(pause.organizationId, transaction))
    ) {
      return;
    }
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
  teams: Team[];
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
      const step =
        finding === undefined
          ? null
          : nextInboundPauseStep(
              pauses.get(`${team.id}:${reason}`),
              finding,
              now
            );
      if (step === null) {
        continue;
      }
      const key = `${reason}:${step}`;
      const change = changes.get(key) ?? { bill, reason, step, teams: [] };
      change.teams.push(team);
      changes.set(key, change);
    }
  }
  return [...changes.values()];
};

const notify = async (
  { bill, reason, teams }: Change,
  notice: Pick<InboundMailNotice, "stopsAt">
) => {
  const recipients = await listNoticeRecipients({ ...bill, teams });
  if (recipients.length === 0) {
    throw new Error("No one can receive the notice about incoming mail.");
  }
  for (const { email } of recipients) {
    // oxlint-disable-next-line no-await-in-loop -- A team has very few owners.
    await sendInboundMailNotice({
      email,
      reason,
      teamNames: teams.map(({ name }) => name),
      ...notice,
    });
  }
};

const applyChange = async (
  change: Change,
  pauses: Map<string, Pause>,
  now: Date
) => {
  const { reason, step, teams } = change;
  const teamIds = teams.map(({ id }) => id);
  if (step === "pause") {
    for (const { id } of teams) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one routing change per second.
      await stopReceiving(id, reason, now);
    }
    await notify(change, { stopsAt: null });
    return;
  }
  if (step === "finalNotice") {
    const stopsAt = new Date(
      Math.max(
        now.getTime() + FINAL_NOTICE_LEAD_MS,
        ...teamIds.map(
          (id) =>
            (pauses.get(`${id}:${reason}`)?.noticeSentAt.getTime() ?? 0) +
            GRACE_MS
        )
      )
    );
    await notify(change, { stopsAt });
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
  await notify(change, {
    stopsAt: reason === "usage" ? "soon" : new Date(now.getTime() + GRACE_MS),
  });
  await db
    .insert(inboundMailPause)
    .values(
      teamIds.map((organizationId) => ({
        noticeSentAt: now,
        organizationId,
        reason,
      }))
    )
    .onConflictDoNothing();
};

/**
 * Stops incoming mail for teams that no longer pay for it, after telling them.
 * Mail that already arrived stays readable. Receiving starts again by itself on
 * the next run once the plan, storage or balance is in order.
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
      const findings = await inspectBill(bill, {
        checkStorage: input.checkStorage,
        now,
      });
      changes.push(...planChanges(bill, findings, pauses, now));
      for (const { id } of bill.teams) {
        for (const reason of REASONS) {
          const pause = pauses.get(`${id}:${reason}`);
          const stillUnknown =
            reason === "storage" &&
            !input.checkStorage &&
            findings.plan.size === 0;
          if (
            pause !== undefined &&
            !stillUnknown &&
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
        await applyChange(change, pauses, now);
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
