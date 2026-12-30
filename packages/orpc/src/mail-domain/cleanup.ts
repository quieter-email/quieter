import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  activeMailDomainReceiptRoute,
  inboundMailDomainReady,
} from "@quieter/database/mail-domain-state";
import {
  inboundMailPause,
  mailDomain,
  mailDomainCleanup,
  mailReceiptRoute,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import { isMailDomainAllowed } from "@quieter/mail/staging-recipients";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  count,
  eq,
  exists,
  inArray,
  isNotNull,
  lte,
  sql,
} from "drizzle-orm";

import {
  deleteEmailIdentity,
  deleteSingleDomainReceiptRule,
  ensureSelfHostReceiptRule,
  getEmailIdentity,
  writeSharedReceiptRule,
} from "./service";

/**
 * The provider allows 200 rules in a set, and that cannot be raised. Its
 * documentation names both 100 and 500 domains as the most for one rule.
 */
const DOMAINS_PER_RULE = 100;
const RULE_ALERT_THRESHOLD = 150;
const JOBS_PER_PASS = 20;
const RETRY_DELAY_MS = 5 * 60_000;
/** The job has two minutes, and one pass can wait for the provider. */
const LAST_PASS_STARTS_MS = 45_000;

const isManagedElsewhere = (domain: string) =>
  !isMailDomainAllowed(domain) ||
  domain === AGENT_INBOX_DOMAIN ||
  domain.endsWith(`.${AGENT_INBOX_DOMAIN}`);

type RuleChange = { added: string[]; removed: string[] };

/** Which domains should receive mail, by the stored state alone. */
const readDomainStates = async (
  domains: string[],
  database: DatabaseTransaction
) => {
  const claims = await database
    .select({
      domain: mailDomain.domain,
      receives: sql<boolean>`coalesce(${activeMailDomainReceiptRoute} and not ${exists(
        database
          .select({ reason: inboundMailPause.reason })
          .from(inboundMailPause)
          .where(
            and(
              eq(inboundMailPause.organizationId, mailDomain.organizationId),
              isNotNull(inboundMailPause.pausedAt)
            )
          )
      )}, false)`,
      verified: sql<boolean>`coalesce(${inboundMailDomainReady}, false)`,
    })
    .from(mailDomain)
    .where(inArray(mailDomain.domain, domains));
  const routes = await database
    .select()
    .from(mailReceiptRoute)
    .where(inArray(mailReceiptRoute.domain, domains));
  const rules = new Map(routes.map((route) => [route.domain, route.rule]));
  return domains.map((domain) => {
    const own = claims.filter((claim) => claim.domain === domain);
    return {
      domain,
      isClaimed: own.length > 0,
      receives: own.some((claim) => claim.receives),
      rule: rules.get(domain) ?? null,
      verified: own.some((claim) => claim.verified),
    };
  });
};

type DomainState = Awaited<ReturnType<typeof readDomainStates>>[number];

/** Groups the changes, so each rule is written once. */
const planRuleChanges = async (
  states: DomainState[],
  database: DatabaseTransaction
) => {
  const changes = new Map<number, RuleChange>();
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return changes;
  }
  const change = (rule: number) => {
    const existing = changes.get(rule) ?? { added: [], removed: [] };
    changes.set(rule, existing);
    return existing;
  };
  const sizes = await database
    .select({ domains: count(), rule: mailReceiptRoute.rule })
    .from(mailReceiptRoute)
    .groupBy(mailReceiptRoute.rule);
  const sizeByRule = new Map(sizes.map((row) => [row.rule, row.domains]));
  for (const { domain, receives, rule } of states) {
    if (rule !== null && !receives) {
      change(rule).removed.push(domain);
      sizeByRule.set(rule, (sizeByRule.get(rule) ?? 0) - 1);
    }
  }
  let free = 1;
  for (const { domain, receives, rule } of states) {
    if (rule !== null || !receives) {
      continue;
    }
    while ((sizeByRule.get(free) ?? 0) >= DOMAINS_PER_RULE) {
      free += 1;
    }
    change(free).added.push(domain);
    sizeByRule.set(free, (sizeByRule.get(free) ?? 0) + 1);
  }
  if (free >= RULE_ALERT_THRESHOLD) {
    reportError(new Error("Mail routes are close to the provider's limit."), {
      operation: "mail-domain:receipt-rules",
    });
  }
  return changes;
};

/** Keeps the stored routes of a rule as they were when the provider refuses. */
const applyRuleChange = async (
  rule: number,
  { added, removed }: RuleChange,
  database: DatabaseTransaction
) => {
  await database.transaction(async (savepoint) => {
    if (removed.length > 0) {
      await savepoint
        .delete(mailReceiptRoute)
        .where(inArray(mailReceiptRoute.domain, removed));
    }
    if (added.length > 0) {
      await savepoint
        .insert(mailReceiptRoute)
        .values(added.map((domain) => ({ domain, rule })));
    }
    const routes = await savepoint
      .select({ domain: mailReceiptRoute.domain })
      .from(mailReceiptRoute)
      .where(eq(mailReceiptRoute.rule, rule))
      .orderBy(asc(mailReceiptRoute.domain));
    await writeSharedReceiptRule(
      rule,
      routes.map(({ domain }) => domain)
    );
    // The new rule already accepts the mail, so nothing is refused in between.
    for (const domain of added) {
      // oxlint-disable-next-line no-await-in-loop -- The provider allows one change per second.
      await deleteSingleDomainReceiptRule(domain);
    }
  });
};

/** Shared rules start at 1. Operator rules are identified by the domain alone. */
export const syncSelfHostRoute = async (
  domain: string,
  configureReceiving: boolean,
  database: DatabaseTransaction
) => {
  await ensureSelfHostReceiptRule(domain, configureReceiving);
  await database
    .insert(mailReceiptRoute)
    .values({ domain, rule: 0 })
    .onConflictDoNothing();
};

const syncOperatorDomain = async (
  state: DomainState,
  database: DatabaseTransaction
) => {
  if (!state.receives) {
    await deleteSingleDomainReceiptRule(state.domain);
    await database
      .delete(mailReceiptRoute)
      .where(eq(mailReceiptRoute.domain, state.domain));
  } else if (state.verified && state.rule === null) {
    // Restore a previously verified route after a billing pause. New routes
    // require explicit setup while the ownership TXT record is present.
    await getEmailIdentity(state.domain);
    await syncSelfHostRoute(state.domain, true, database);
  }
};

/** Removes what the provider still keeps for one domain. */
const removeLeftovers = async (
  state: DomainState,
  database: DatabaseTransaction
) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    await syncOperatorDomain(state, database);
  } else if (state.rule === null && !state.receives) {
    await deleteSingleDomainReceiptRule(state.domain);
  }
  if (state.isClaimed) {
    return true;
  }
  // A setup of the same domain holds this lock while it creates the identity.
  // Waiting here could deadlock with it, so it is tried again later.
  const [lock] = await database.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_xact_lock(hashtextextended(${state.domain}, 0)) as locked`
  );
  if (!lock?.locked) {
    return false;
  }
  const [claim] = await database
    .select({ id: mailDomain.id })
    .from(mailDomain)
    .where(eq(mailDomain.domain, state.domain))
    .limit(1);
  if (claim === undefined) {
    await deleteEmailIdentity(state.domain);
  }
  return true;
};

/**
 * Brings the provider in line with the stored state. Queued domains stay
 * queued until that has worked, so a crash at any point is repaired by the
 * next pass.
 */
const syncQueuedDomains = async (domain?: string) =>
  await db.transaction(async (database) => {
    if (domain !== undefined) {
      // Someone waits for this one. The job takes over when others are busy.
      await database.execute(sql`set local lock_timeout = '10s'`);
    }
    // One writer at a time. The provider allows one change per second anyway.
    await database.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('mail-receipt-rules', 0))`
    );
    const now = new Date();
    const jobs = await database
      .select({ domain: mailDomainCleanup.domain })
      .from(mailDomainCleanup)
      .where(
        and(
          lte(mailDomainCleanup.notBefore, now),
          domain === undefined
            ? undefined
            : eq(mailDomainCleanup.domain, domain)
        )
      )
      .orderBy(asc(mailDomainCleanup.notBefore), asc(mailDomainCleanup.domain))
      .limit(JOBS_PER_PASS)
      .for("update", { skipLocked: true });
    if (jobs.length === 0) {
      return { failed: 0, taken: 0 };
    }
    const taken = jobs.map((job) => job.domain);
    const failed = new Set<string>();
    const pending = taken.filter((name) => !isManagedElsewhere(name));
    if (serverEnv.QUIETER_SELF_HOSTED === true) {
      // Manual DNS checks write dedicated rules under the domain lock.
      // Never wait on a verifier that may also need the queue row.
      for (const name of pending) {
        // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
        const [lock] = await database.execute<{ locked: boolean }>(
          sql`select pg_try_advisory_xact_lock(hashtextextended(${name}, 0)) as locked`
        );
        if (!lock?.locked) {
          failed.add(name);
        }
      }
    }
    const states = await readDomainStates(
      pending.filter((name) => !failed.has(name)),
      database
    );
    for (const [rule, change] of await planRuleChanges(states, database)) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
        await applyRuleChange(rule, change, database);
      } catch (error) {
        reportError(error, { operation: "mail-domain:receipt-rule" });
        for (const name of [...change.added, ...change.removed]) {
          failed.add(name);
        }
      }
    }
    for (const state of states) {
      if (failed.has(state.domain)) {
        continue;
      }
      try {
        // oxlint-disable-next-line no-await-in-loop -- One transaction runs one query at a time.
        if (!(await removeLeftovers(state, database))) {
          failed.add(state.domain);
        }
      } catch (error) {
        reportError(error, { operation: "mail-domain:leftovers" });
        failed.add(state.domain);
      }
    }
    const done = taken.filter((name) => !failed.has(name));
    if (done.length > 0) {
      await database
        .delete(mailDomainCleanup)
        .where(inArray(mailDomainCleanup.domain, done));
    }
    if (failed.size > 0) {
      await database
        .update(mailDomainCleanup)
        .set({ notBefore: new Date(now.getTime() + RETRY_DELAY_MS) })
        .where(inArray(mailDomainCleanup.domain, [...failed]));
    }
    return { failed: failed.size, taken: taken.length };
  });

/**
 * Applies a queued change right away. The caller must have committed it. When
 * this fails, the job repeats it within minutes.
 */
export const syncMailDomainNow = async (domain: string) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    return;
  }
  try {
    await syncQueuedDomains(domain);
  } catch (error) {
    reportError(error, { operation: "mail-domain:sync-now" });
  }
};

export const drainMailDomainCleanup = async () => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "local") {
    return;
  }
  const startedAt = Date.now();
  let failed = 0;
  while (Date.now() - startedAt < LAST_PASS_STARTS_MS) {
    // oxlint-disable-next-line no-await-in-loop -- Each pass commits before the next.
    const pass = await syncQueuedDomains();
    failed += pass.failed;
    if (pass.taken < JOBS_PER_PASS) {
      break;
    }
  }
  if (failed > 0) {
    throw new Error(
      `Routes could not be updated. Failed mail domains: ${failed}. The next run tries again.`
    );
  }
};
