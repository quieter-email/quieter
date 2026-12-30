import { ORPCError } from "@orpc/server";
import { SEARCH_EMBEDDING_MODEL_KEY } from "@quieter/ai/search-embeddings";
import { getAiUsageCostMicroCents } from "@quieter/billing/ai-pricing";
import {
  createMailboxAiBillingContext,
  readMailHistoryUsage,
} from "@quieter/billing/ai-reservation";
import { getBillingBudget } from "@quieter/billing/budget";
import { ledgerUsageKind } from "@quieter/billing/credits";
import { areAutoTopUpsConfigured } from "@quieter/billing/top-ups";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { agentMailbox } from "@quieter/database/mailbox-ownership";
import {
  billingAccountSettings,
  billingCreditUsageEvent,
  gmailCapturedMessage,
  gmailLabel,
  mailHistoryRun,
  mailbox,
  managedMailLabel,
  managedMailMessage,
  organization,
  semanticEmbedding,
  semanticIndexRequest,
} from "@quieter/database/schema";
import type { MailHistoryFeature } from "@quieter/database/schema";
import {
  OLDER_MAIL_PREVIEW_TTL_MS,
  olderMailSince,
  SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES,
} from "@quieter/mail/search";
import type { OlderMailRange } from "@quieter/mail/search";
import {
  and,
  desc,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";

import { enqueueMailDispatch } from "./mail-dispatch";
import {
  historyPage,
  readOlderMailVolume,
  selectOlderMail,
} from "./mail-history-selection";
import { isMailboxImportanceEnabled } from "./mailbox/importance-preference";
import { assertAccessibleMailbox } from "./mailbox/service";
import { semanticGmailMessageTimeMs } from "./semantic-search-sources";

type Scope = { mailboxId: string; userId: string };
type Selection = Scope & {
  range: OlderMailRange;
  features: MailHistoryFeature[];
};
type Run = typeof mailHistoryRun.$inferSelect;
const perDollar = 100_000_000;
const stale = () =>
  new ORPCError("CONFLICT", {
    message:
      "Older mail or billing changed. Review the current estimate before starting.",
  });
const features = ["search", "importance", "autoLabel"] as const;

export const historyAccess = async (input: Scope) => {
  const box = await assertAccessibleMailbox(input);
  const [team] = await db
    .select({ agentMailbox, id: organization.id, name: organization.name })
    .from(mailbox)
    .innerJoin(organization, eq(organization.id, mailbox.organizationId))
    .where(
      and(eq(mailbox.id, input.mailboxId), eq(mailbox.status, "connected"))
    );
  if (
    team === undefined ||
    team.agentMailbox ||
    team.id !== box.organizationId
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "Older mail is unavailable for this mailbox.",
    });
  }
  const billing = await createMailboxAiBillingContext({
    externalId: "older-mail",
    mailboxId: input.mailboxId,
    usageKind: "searchPreparation",
    userId: input.userId,
  });
  if (billing.organizationId !== team.id) {
    throw stale();
  }
  return {
    billing,
    canManage: box.capabilities.canManageLabels,
    provider: box.provider,
    teamName: team.name,
  };
};

export const requireHistoryManager = (
  access: Awaited<ReturnType<typeof historyAccess>>
) => {
  if (!access.canManage) {
    throw new ORPCError("FORBIDDEN", {
      message: "Only mailbox managers can process older mail.",
    });
  }
};

export const sameHistoryPayer = (
  run: Pick<Run, "billingUserId" | "periodStart" | "organizationId">,
  { billing }: Awaited<ReturnType<typeof historyAccess>>
) =>
  run.organizationId === billing.organizationId &&
  run.billingUserId === (billing.account?.billingOwnerUserId ?? null) &&
  run.periodStart?.getTime() === billing.account?.currentPeriodStart.getTime();

const latestRun = async (
  mailboxId: string,
  client: Pick<typeof db, "select"> = db
) => {
  const [run] = await client
    .select({
      billingUserId: mailHistoryRun.billingUserId,
      count: mailHistoryRun.count,
      days: mailHistoryRun.days,
      features: mailHistoryRun.features,
      id: mailHistoryRun.id,
      maxMicroCents: mailHistoryRun.maxMicroCents,
      maxTopUpMicroCents: mailHistoryRun.maxTopUpMicroCents,
      organizationId: mailHistoryRun.organizationId,
      page: mailHistoryRun.page,
      periodStart: mailHistoryRun.periodStart,
      processed: mailHistoryRun.processed,
      startedAt: mailHistoryRun.startedAt,
      state: mailHistoryRun.state,
      truncated: mailHistoryRun.truncated,
      userId: mailHistoryRun.userId,
    })
    .from(mailHistoryRun)
    .where(eq(mailHistoryRun.mailboxId, mailboxId))
    .orderBy(desc(mailHistoryRun.startedAt))
    .limit(1);
  return run;
};

const readUsage = async (
  input: Scope,
  billing: Awaited<ReturnType<typeof historyAccess>>["billing"]
) => {
  const usage = {
    autoLabel: { newMail: 0, olderMail: 0 },
    importance: { newMail: 0, olderMail: 0 },
    search: { newMail: 0, olderMail: 0 },
  };
  if (!billing.account) {
    return usage;
  }
  const event = billingCreditUsageEvent;
  const kind = ledgerUsageKind;
  const older = sql<boolean>`(${event.metadata}->>'mailHistoryRunId') is not null`;
  const rows = await db
    .select({
      cost: sql`sum(${event.chargeableCostMicroCents})`.mapWith(Number),
      kind,
      older,
    })
    .from(event)
    .where(
      and(
        eq(event.category, "ai"),
        eq(event.organizationId, billing.organizationId),
        gte(event.createdAt, billing.account.currentPeriodStart),
        lt(event.createdAt, billing.account.currentPeriodEnd),
        sql`${event.metadata}->>'mailboxId' = ${input.mailboxId}`
      )
    )
    .groupBy(kind, older);
  for (const row of rows) {
    const feature = features.find(
      (f) => (f === "search" ? "searchPreparation" : f) === row.kind
    );
    if (feature) {
      usage[feature][row.older ? "olderMail" : "newMail"] =
        row.cost / perDollar;
    }
  }
  return usage;
};

const readCoverage = async (
  { mailboxId }: Scope,
  provider: "managed" | "gmail"
) => {
  const coverage: Record<MailHistoryFeature, Date | null> = {
    autoLabel: null,
    importance: null,
    search: null,
  };
  const [search, runs] = await Promise.all([
    provider === "gmail"
      ? db
          .select({
            ms: sql`min(${semanticGmailMessageTimeMs})`.mapWith(Number),
          })
          .from(gmailCapturedMessage)
          .innerJoin(
            semanticEmbedding,
            and(
              eq(
                semanticEmbedding.gmailMailboxId,
                gmailCapturedMessage.mailboxId
              ),
              eq(
                semanticEmbedding.gmailMessageId,
                gmailCapturedMessage.messageId
              )
            )
          )
          .where(
            and(
              eq(gmailCapturedMessage.mailboxId, mailboxId),
              eq(semanticEmbedding.model, SEARCH_EMBEDDING_MODEL_KEY)
            )
          )
      : db
          .select({
            ms: sql`extract(epoch from min(${managedMailMessage.sentAt})) * 1000`.mapWith(
              Number
            ),
          })
          .from(managedMailMessage)
          .innerJoin(
            semanticEmbedding,
            eq(semanticEmbedding.managedMessageId, managedMailMessage.id)
          )
          .where(
            and(
              eq(managedMailMessage.mailboxId, mailboxId),
              eq(semanticEmbedding.model, SEARCH_EMBEDDING_MODEL_KEY)
            )
          ),
    db
      .select({
        cutoff: mailHistoryRun.cutoff,
        days: mailHistoryRun.days,
        features: mailHistoryRun.features,
        page: mailHistoryRun.page,
        state: mailHistoryRun.state,
        truncated: mailHistoryRun.truncated,
      })
      .from(mailHistoryRun)
      .where(
        and(
          eq(mailHistoryRun.mailboxId, mailboxId),
          or(
            gt(mailHistoryRun.processed, 0),
            sql`(${mailHistoryRun.page}->>'completed')::bigint > 0`
          )
        )
      ),
  ]);
  if (search[0]?.ms) {
    coverage.search = new Date(search[0].ms);
  }
  const allMail = new Set<MailHistoryFeature>();
  const partial = new Set<MailHistoryFeature>();
  for (const run of runs) {
    const range = run.page?.range ?? run.days;
    if (
      run.truncated ||
      run.state !== "done" ||
      (typeof range === "object" && "newest" in range)
    ) {
      for (const feature of run.features) {
        partial.add(feature);
      }
      continue;
    }
    if (range === "all") {
      for (const feature of run.features) {
        if (feature !== "search") {
          allMail.add(feature);
        }
      }
      continue;
    }
    const since = olderMailSince(range, run.cutoff);
    for (const f of run.features) {
      if (f !== "search" && (coverage[f] === null || since < coverage[f])) {
        coverage[f] = since;
      }
    }
  }
  return { allMail: [...allMail], coverage, partialCoverage: [...partial] };
};

export const olderMailStatus = async (input: Scope) => {
  const access = await historyAccess(input);
  const { billing, provider, teamName, canManage } = access;
  const current = await latestRun(input.mailboxId);
  const run =
    current?.organizationId === billing.organizationId ? current : undefined;
  const [cost, usage, { allMail, coverage, partialCoverage }, volume] =
    await Promise.all([
      readMailHistoryUsage(db, billing, run?.id),
      readUsage(input, billing),
      readCoverage(input, provider),
      readOlderMailVolume({ ...input, before: new Date(), provider }),
    ]);
  return {
    allMail,
    canManage,
    coverage,
    mailboxId: input.mailboxId,
    partialCoverage,
    periodStart: billing.account?.currentPeriodStart ?? null,
    run: run
      ? {
          added: cost.addedSpent / perDollar,
          canResume:
            canManage &&
            run.userId === input.userId &&
            sameHistoryPayer(run, access),
          count: run.page ? run.page.completed + run.page.pending : run.count,
          estimatedHigh: run.page?.estimatedHigh ?? null,
          features: run.features,
          hasMore: Boolean(run.page?.next) || run.truncated,
          id: run.id,
          max: run.maxMicroCents / perDollar,
          needsReview: !sameHistoryPayer(run, access),
          processed: run.page
            ? run.page.completed + Math.min(run.processed, run.page.pending)
            : run.processed,
          range: run.page?.range ?? run.days,
          spent: cost.spent / perDollar,
          startedAt: run.startedAt,
          state: run.state,
          truncated: run.truncated,
        }
      : null,
    teamName,
    unlimited: billing.account === null,
    usage,
    volume,
  };
};

const estimateCosts = (
  items: Run["items"],
  labels: number,
  unlimited: boolean,
  additional?: (feature: MailHistoryFeature) => number
) => {
  const range = (feature: MailHistoryFeature, low: number, high: number) => {
    const count =
      items.filter((item) => item.features.includes(feature)).length +
      (additional?.(feature) ?? 0);
    const price = (dollarsPerMillionEmails: number) =>
      unlimited || count === 0 || dollarsPerMillionEmails === 0
        ? 0
        : getAiUsageCostMicroCents(
            (count * dollarsPerMillionEmails) / 1_000_000
          ) / perDollar;
    return { count, high: price(high), low: price(low) };
  };
  return {
    autoLabel: range("autoLabel", 40 * labels, 87 * labels),
    importance: range("importance", 120, 260),
    search: range("search", 105, 190),
  };
};

export const prepareOlderMail = async (
  input: Omit<Selection, "features">,
  before: Date
) => {
  const access = await historyAccess(input);
  requireHistoryManager(access);
  const { billing, provider } = access;
  const previous = await latestRun(input.mailboxId);
  if (
    previous !== undefined &&
    previous.state !== "done" &&
    previous.state !== "stopped"
  ) {
    throw new ORPCError("CONFLICT", {
      message: "Finish or stop the current older mail run first.",
    });
  }
  const since = olderMailSince(input.range, before);
  if (!Number.isFinite(since.getTime()) || since >= before) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a start date in the past.",
    });
  }
  // Give the free setup first choice of messages before quoting paid search.
  const [pending] = await db
    .select({ id: semanticIndexRequest.userId })
    .from(semanticIndexRequest)
    .where(
      and(
        eq(semanticIndexRequest.mailboxId, input.mailboxId),
        eq(semanticIndexRequest.kind, "mail"),
        eq(
          semanticIndexRequest.mailLiveSince,
          semanticIndexRequest.mailBackfillStartedAt
        ),
        gte(semanticIndexRequest.mailBackfillStartedAt, since),
        isNotNull(semanticIndexRequest.preparationPayer),
        isNull(semanticIndexRequest.completedAt),
        sql`coalesce(cardinality(${semanticIndexRequest.mailBackfillMessageIds}),0)<${SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES}`
      )
    )
    .limit(1);
  const searchSetupPending = pending !== undefined;
  const importanceEnabled = await isMailboxImportanceEnabled(
    db,
    input.mailboxId
  );
  const label = provider === "gmail" ? gmailLabel : managedMailLabel;
  const labels = await db.$count(
    label,
    and(
      eq(label.mailboxId, input.mailboxId),
      sql`coalesce(${label.autoLabel}->>'enabled','true') = 'true'`
    )
  );
  const selection = await selectOlderMail({
    ...input,
    before,
    features: features.filter(
      (feature) =>
        (feature !== "search" || !searchSetupPending) &&
        (feature !== "autoLabel" || labels > 0) &&
        (feature !== "importance" || importanceEnabled)
    ),
    provider,
  });
  const { items, volume, pages, volumeEstimated } = selection;
  const choices = pages.map(({ feature, next, overlap, size, total }) => {
    const candidates = items.filter((item) => item.within.includes(feature));
    const estimates = estimateCosts(
      candidates,
      labels,
      billing.account === null,
      (key) => {
        if (!next || total === null) {
          return 0;
        }
        const matching = pages.find((page) => page.feature === key);
        if (!matching) {
          return 0;
        }
        const unseen =
          matching.total === null
            ? total
            : matching.total -
              (overlap.find((entry) => entry.feature === key)?.count ?? 0);
        return Math.min(total - size, unseen);
      }
    );
    const groups = Object.values(
      Object.groupBy(candidates, (item) => item.features.join(","))
    ).flatMap((group) =>
      group === undefined
        ? []
        : [{ count: group.length, features: group[0].features }]
    );
    return {
      estimates,
      feature,
      groups,
      size,
      total,
      truncated: next !== null,
    };
  });
  const estimates = estimateCosts(items, labels, billing.account === null);
  const scope = {
    billingUserId: billing.account?.billingOwnerUserId ?? null,
    mailboxId: input.mailboxId,
    organizationId: billing.organizationId,
    periodStart: billing.account?.currentPeriodStart ?? null,
    range: input.range,
    userId: input.userId,
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify([
        scope,
        before,
        previous?.id,
        items,
        provider === "gmail"
          ? choices.map(({ feature, groups, size, truncated }) => ({
              feature,
              groups,
              size,
              truncated,
            }))
          : choices,
        labels,
        importanceEnabled,
      ])
    )
  );
  const previewToken = `${before.getTime()}.${Array.from(
    new Uint8Array(digest),
    (n) => n.toString(16).padStart(2, "0")
  ).join("")}`;
  return {
    billing,
    preview: {
      choices,
      estimatedVolume: volumeEstimated,
      estimates,
      hasLabels: labels > 0,
      importanceEnabled,
      previewToken,
      searchSetupPending,
      volume,
    },
    previousId: previous?.id,
    scope,
    selection,
  };
};

const wake = async (tx: DatabaseTransaction, mailboxId: string) =>
  await enqueueMailDispatch(tx, {
    kind: "maintenance",
    scopeKey: mailboxId,
    task: "older-mail",
  });

type Billing = Awaited<ReturnType<typeof historyAccess>>["billing"];

const fundingFor = async (billing: Billing, amount: number) => {
  const { account, actorUserId } = billing;
  if (!account) {
    return {
      added: 0,
      approved: true,
      auto: null,
      available: null,
      flexibleAdded: 0,
    };
  }
  const payer = account.billingOwnerUserId;
  const owner = payer !== undefined && payer === actorUserId;
  const [budget, [settings]] = await Promise.all([
    getBillingBudget(account, db),
    payer && areAutoTopUpsConfigured()
      ? db
          .select({
            amount: billingAccountSettings.autoTopUpAmountCents,
            threshold: billingAccountSettings.autoTopUpThresholdCents,
          })
          .from(billingAccountSettings)
          .where(
            and(
              eq(billingAccountSettings.userId, payer),
              eq(billingAccountSettings.autoTopUpEnabled, true),
              sql`${billingAccountSettings.topUpsBlockedAt} is null`
            )
          )
          .limit(1)
      : [],
  ]);
  const approved = amount <= budget.authorizedCostMicroCents;
  const threshold = settings?.threshold ?? 0;
  const purchase = settings?.amount ?? 0;
  // Automatic purchases use the whole settled account, independent of this team's cap.
  const mayTopUp =
    threshold > 0 &&
    purchase > 0 &&
    budget.settledIncludedRemainingMicroCents +
      budget.settledTopUpBalanceMicroCents -
      amount <
      threshold * 1_000_000;
  const added = approved
    ? Math.max(0, amount - budget.includedRemainingMicroCents)
    : 0;
  return {
    added,
    approved,
    auto:
      approved && mayTopUp
        ? {
            amount: owner ? purchase / 100 : null,
            threshold: owner ? threshold / 100 : null,
          }
        : null,
    available: owner ? budget.authorizedCostMicroCents / perDollar : null,
    flexibleAdded:
      approved && (owner || amount <= budget.topUpRemainingMicroCents)
        ? Math.min(amount, budget.topUpRemainingMicroCents)
        : added,
  };
};

export const olderMailFunding = async (
  input: Scope & { amountMicroCents: number }
) => {
  const access = await historyAccess(input);
  requireHistoryManager(access);
  return await fundingFor(access.billing, input.amountMicroCents);
};

type Approval = Pick<Awaited<ReturnType<typeof fundingFor>>, "added" | "auto">;

const checkBudget = async (
  billing: Billing,
  amount: number,
  reviewed: Approval | undefined
) => {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !reviewed) {
    throw stale();
  }
  const quote = await fundingFor(billing, amount);
  if (!quote.approved) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Choose a maximum within the available balance and team spending limit.",
    });
  }
  if (
    quote.added > reviewed.added ||
    (quote.auto &&
      (quote.auto.amount !== reviewed.auto?.amount ||
        quote.auto.threshold !== reviewed.auto?.threshold))
  ) {
    throw stale();
  }
  return Math.min(quote.flexibleAdded, reviewed.added);
};

export const startOlderMail = async (
  input: Selection & { max: number; previewToken: string; funding: Approval }
) => {
  const before = Number(input.previewToken.split(".")[0]);
  if (
    !Number.isSafeInteger(before) ||
    before > Date.now() ||
    Date.now() - before > OLDER_MAIL_PREVIEW_TTL_MS
  ) {
    throw stale();
  }
  const { preview, scope, selection, billing, previousId } =
    await prepareOlderMail(input, new Date(before));
  const selected = preview.choices
    .filter((option) => input.features.includes(option.feature))
    .map((option) => option.feature);
  const batch = historyPage(selection, input.range, selected);
  const choice = preview.choices.find(
    (option) => option.feature === selected[0]
  );
  const estimatedHigh =
    choice !== undefined && choice.total !== null
      ? selected.reduce((sum, key) => sum + choice.estimates[key].high, 0)
      : undefined;
  if (
    !batch.count ||
    (!batch.items.length && !batch.page.next) ||
    preview.previewToken !== input.previewToken
  ) {
    throw stale();
  }
  const maxMicroCents = Math.round(input.max * perDollar);
  const maxTopUpMicroCents = await checkBudget(
    billing,
    maxMicroCents,
    input.funding
  );
  await db.transaction(async (tx) => {
    const [box] = await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(
        and(
          eq(mailbox.id, input.mailboxId),
          eq(mailbox.organizationId, scope.organizationId),
          eq(mailbox.status, "connected")
        )
      )
      .for("update");
    const latest = await latestRun(input.mailboxId, tx);
    if (box === undefined || latest?.id !== previousId) {
      throw stale();
    }
    await tx.insert(mailHistoryRun).values({
      billingUserId: scope.billingUserId,
      days: typeof scope.range === "number" ? scope.range : 90,
      mailboxId: scope.mailboxId,
      organizationId: scope.organizationId,
      periodStart: scope.periodStart,
      userId: scope.userId,
      ...batch,
      cutoff: new Date(before),
      features: selected,
      id: crypto.randomUUID(),
      maxMicroCents,
      maxTopUpMicroCents,
      page: { ...batch.page, estimatedHigh },
      startedAt: new Date(),
      state: "running",
      truncated: false,
    });
    await wake(tx, input.mailboxId);
  });
};

export const changeOlderMail = async (
  input: Scope & {
    action: "pause" | "resume" | "extend" | "stop";
    runId: string;
    additional?: number;
    funding?: Approval;
    reviewedMax: number;
  }
) => {
  const access = await historyAccess(input);
  requireHistoryManager(access);
  const run = await latestRun(input.mailboxId);
  if (
    run === undefined ||
    run.id !== input.runId ||
    run.maxMicroCents !== Math.round(input.reviewedMax * perDollar) ||
    run.state === "done" ||
    run.state === "stopped"
  ) {
    throw stale();
  }
  let state: Run["state"];
  let { maxMicroCents, maxTopUpMicroCents } = run;
  switch (input.action) {
    case "stop": {
      state = "stopped";
      break;
    }
    case "pause": {
      if (run.state !== "running") {
        throw stale();
      }
      state = "paused";
      break;
    }
    case "extend":
    case "resume": {
      if (run.userId !== input.userId || !sameHistoryPayer(run, access)) {
        throw new ORPCError("CONFLICT", {
          message: "Stop this run and review a new one with the current payer.",
        });
      }
      if (run.state === "limit") {
        const usage = await readMailHistoryUsage(db, access.billing, run.id);
        const remaining = maxMicroCents - usage.spent;
        if (
          usage.held !== 0 ||
          (remaining > 0 && input.action !== "resume") ||
          (remaining <= 0 && input.action !== "extend")
        ) {
          throw stale();
        }
        const extra =
          input.action === "extend"
            ? Math.round((input.additional ?? 0) * perDollar)
            : 0;
        if (!Number.isSafeInteger(maxMicroCents + extra)) {
          throw stale();
        }
        const added = await checkBudget(
          access.billing,
          remaining + extra,
          input.funding
        );
        maxTopUpMicroCents = usage.added + added;
        maxMicroCents += extra;
      } else if (
        input.action !== "resume" ||
        (run.state !== "paused" && run.state !== "failed")
      ) {
        throw stale();
      }
      state = "running";
      break;
    }
    default: {
      throw stale();
    }
  }
  await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(mailHistoryRun)
      .set({
        attempts: 0,
        items: state === "stopped" ? [] : undefined,
        leaseExpiresAt: null,
        leaseToken: null,
        maxMicroCents,
        maxTopUpMicroCents,
        page:
          state === "stopped" && run.page
            ? sql`jsonb_set(${mailHistoryRun.page}, '{next}', 'null'::jsonb)`
            : undefined,
        state,
        truncated:
          state === "stopped" && run.page
            ? sql`(${mailHistoryRun.page}->>'next') is not null`
            : undefined,
      })
      .where(
        and(
          eq(mailHistoryRun.id, run.id),
          eq(mailHistoryRun.mailboxId, input.mailboxId),
          eq(mailHistoryRun.state, run.state),
          eq(mailHistoryRun.maxMicroCents, run.maxMicroCents)
        )
      )
      .returning({ id: mailHistoryRun.id });
    if (updated === undefined) {
      throw stale();
    }
    if (state === "running") {
      await wake(tx, input.mailboxId);
    }
  });
};
