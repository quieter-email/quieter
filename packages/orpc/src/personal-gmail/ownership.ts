import { AsyncLocalStorage } from "node:async_hooks";

import { ORPCError } from "@orpc/server";
import { db, withDatabaseRequestLifetime } from "@quieter/database/client";
import type {
  DatabaseExecutor,
  DatabaseTransaction,
} from "@quieter/database/client";
import { readPersonalGmailOwnership } from "@quieter/database/mailbox-ownership";
import {
  billingAccountSettings,
  gmailCredential,
  mailbox,
  personalGmailAdmission,
  personalGmailOwnership,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { personalGmailProbeSchema } from "@quieter/mail/dispatch";
import { signMailPayload } from "@quieter/mail/updates";
import { and, eq } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";
import { hasPlatformOperationsAccess } from "../operations-access";
import { readPersonalGmailBlockers } from "./blockers";

type Ownership = typeof personalGmailOwnership.$inferSelect;
type Operation = {
  mailboxId: string;
  source: "production" | "background" | "candidate";
  procedure?: string;
  actorUserId?: string;
  independent?: boolean;
  epoch?: number;
  buildId?: string;
};
type Route =
  | { kind: "production" }
  | { kind: "paused" }
  | { kind: "candidate"; buildId: string; epoch: number };
type OwnerRequest = { mailboxId: string; userId: string };
type Switch = OwnerRequest & {
  expectedEpoch: number;
  target: Ownership["owner"];
  requestId: string;
  buildId: string | null;
};
// Resolves to a check the activating transaction repeats, or null when the
// current configuration differs from the one the owner reviewed.
type VerifyReview = () => Promise<
  ((tx: DatabaseExecutor) => Promise<Ownership["reviewedAutomation"]>) | null
>;

const admitted = new AsyncLocalStorage<
  | {
      mailboxId: string;
      route: Route;
      open: boolean;
    }
  | undefined
>();
const subject = () =>
  serverEnv.QUIETER_DEPLOYMENT_ENV === "production"
    ? serverEnv.QUIETER_PERSONAL_GMAIL_SUBJECT?.trim()
    : undefined;
const availableBuild = () => {
  const id = serverEnv.QUIETER_PERSONAL_BUILD_ID;
  return id && /^[0-9a-f]{40}$/u.test(id) ? id : null;
};
const denied = () =>
  new ORPCError("CONFLICT", {
    message:
      "Mailbox processing has changed. Refresh the mailbox and try again.",
  });

const readConfiguredAccount = async (
  tx: DatabaseExecutor,
  mailboxId: string,
  userId?: string,
  { requireConnected = true } = {}
) => {
  const configured = subject();
  if (!configured) {
    return null;
  }
  const [credential] = await tx
    .select({
      googleSubject: gmailCredential.googleSubject,
      ownerUserId: mailbox.ownerUserId,
      status: mailbox.status,
    })
    .from(gmailCredential)
    .innerJoin(mailbox, eq(mailbox.id, gmailCredential.mailboxId))
    .where(
      and(
        eq(gmailCredential.mailboxId, mailboxId),
        eq(gmailCredential.googleSubject, configured),
        eq(mailbox.provider, "gmail"),
        requireConnected ? eq(mailbox.status, "connected") : undefined,
        userId === undefined ? undefined : eq(mailbox.ownerUserId, userId)
      )
    );
  return credential ?? null;
};

const eligible = async (
  tx: DatabaseExecutor,
  mailboxId: string,
  userId?: string,
  options?: { lock?: boolean }
) => {
  const account = await readConfiguredAccount(tx, mailboxId, userId);
  if (
    !account?.ownerUserId ||
    !(await hasPlatformOperationsAccess(account.ownerUserId, tx, options))
  ) {
    return null;
  }
  return account;
};

// Match the credential lock order used by account deletion and disconnect.
// Check closure after acquiring the lock so a concurrent shutdown is visible.
const lockAccount = async (
  tx: DatabaseTransaction,
  mailboxId: string,
  userId: string,
  { requireConnected = true, requirePlatformAdmin = true } = {}
) => {
  const [credential] = await tx
    .select({ id: gmailCredential.mailboxId })
    .from(mailbox)
    .innerJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
    .where(and(eq(mailbox.id, mailboxId), eq(mailbox.ownerUserId, userId)))
    .for("update");
  if (credential === undefined) {
    throw new ORPCError("NOT_FOUND");
  }
  const account = await readConfiguredAccount(tx, mailboxId, userId, {
    requireConnected,
  });
  if (
    !account ||
    (requirePlatformAdmin &&
      !(await hasPlatformOperationsAccess(userId, tx, { lock: true })))
  ) {
    throw new ORPCError("FORBIDDEN");
  }
  const [settings] = await tx
    .select({ closing: billingAccountSettings.deletionRequestedAt })
    .from(billingAccountSettings)
    .where(eq(billingAccountSettings.userId, userId));
  if (settings?.closing) {
    throw denied();
  }
  return account;
};

const ownershipKey = (mailboxId: string) =>
  eq(personalGmailOwnership.mailboxId, mailboxId);
const lockOwner = async (
  tx: DatabaseTransaction,
  mailboxId: string,
  googleSubject: string
) => {
  await tx
    .insert(personalGmailOwnership)
    .values({ googleSubject, mailboxId })
    .onConflictDoNothing();
  const [state] = await tx
    .select()
    .from(personalGmailOwnership)
    .where(ownershipKey(mailboxId))
    .for("update");
  if (state?.googleSubject !== googleSubject) {
    throw denied();
  }
  return state;
};

const routeFor = (state: Ownership, hasStagingAccess: boolean): Route => {
  if (state.target !== null) {
    return { kind: "paused" };
  }
  if (state.owner === "production") {
    return { kind: "production" };
  }
  if (
    !hasStagingAccess ||
    state.googleSubject !== subject() ||
    !state.buildId ||
    state.buildId !== availableBuild()
  ) {
    return { kind: "paused" };
  }
  return { buildId: state.buildId, epoch: state.epoch, kind: "candidate" };
};

const readLiveRoute = async (
  tx: DatabaseExecutor,
  mailboxId: string,
  userId?: string
): Promise<Route> => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production") {
    return { kind: "production" };
  }
  const state = await readPersonalGmailOwnership(tx, mailboxId);
  if (state === null) {
    return { kind: "production" };
  }
  if (state.target !== null) {
    return { kind: "paused" };
  }
  if (state.owner === "production") {
    return { kind: "production" };
  }
  const account = await eligible(tx, mailboxId, userId);
  return routeFor(
    state,
    account !== null && account.googleSubject === state.googleSubject
  );
};

export const getPersonalGmailRoute = async (
  mailboxId: string
): Promise<Route> => {
  const current = admitted.getStore();
  if (current?.mailboxId === mailboxId) {
    if (!current.open) {
      return { kind: "paused" };
    }
    if (current.route.kind !== "candidate") {
      return current.route;
    }
    const live = await readLiveRoute(db, mailboxId);
    if (
      live.kind !== "candidate" ||
      live.buildId !== current.route.buildId ||
      live.epoch !== current.route.epoch
    ) {
      return { kind: "paused" };
    }
    return live;
  }
  return await readLiveRoute(db, mailboxId);
};

const blockingWork = async (
  tx: DatabaseExecutor,
  mailboxId: string,
  restoreReminders = false
) => {
  const [pending] = await tx
    .select({ id: personalGmailAdmission.id })
    .from(personalGmailAdmission)
    .where(eq(personalGmailAdmission.mailboxId, mailboxId))
    .limit(1);
  const blockers = await readPersonalGmailBlockers(mailboxId, tx, {
    restoreReminders,
  });
  if (pending !== undefined) {
    blockers.push(
      "A mailbox operation is still in progress. Wait for it to finish or review the operation."
    );
  }
  return blockers;
};

const readPersonalGmailStatus = async (
  { mailboxId, userId }: OwnerRequest,
  { includeBlockers = true, recovery = false } = {}
) => {
  const account = await readConfiguredAccount(db, mailboxId, userId, {
    requireConnected: false,
  });
  if (!account?.ownerUserId) {
    return null;
  }
  const hasAccess = await hasPlatformOperationsAccess(account.ownerUserId);
  if (!recovery && !hasAccess) {
    return null;
  }
  const row = await readPersonalGmailOwnership(db, mailboxId);
  // A revoked grant must not hide an active handoff. New switches still require a connected grant.
  if (!recovery && account.status !== "connected" && row === null) {
    return null;
  }
  const blockers = includeBlockers
    ? await blockingWork(db, mailboxId, recovery && row?.owner === "staging")
    : [];
  let phase: "active" | "switching" | "attention" = "active";
  if (row?.target) {
    phase = blockers.length > 0 ? "attention" : "switching";
  } else if (row?.owner === "staging" && account.status !== "connected") {
    phase = "attention";
    blockers.push("Gmail needs to be reconnected. Return to production.");
  } else if (account.status !== "connected") {
    blockers.push("Reconnect Gmail before switching to staging.");
  } else if (row !== null && routeFor(row, hasAccess).kind === "paused") {
    phase = "attention";
    blockers.push(
      hasAccess
        ? "The approved build is unavailable. Return to production."
        : "Platform operations access is revoked. Return to production."
    );
  }
  return {
    availableBuildId: account.status === "connected" ? availableBuild() : null,
    blockers,
    buildId: row?.buildId ?? null,
    epoch: row?.epoch ?? 0,
    owner: row?.owner ?? "production",
    phase,
    target: row?.target ?? null,
  };
};

export const getPersonalGmailStatus = async (
  owner: OwnerRequest,
  { includeBlockers = true } = {}
) => await readPersonalGmailStatus(owner, { includeBlockers });

export const getPersonalGmailRecoveryStatus = async (owner: OwnerRequest) =>
  await readPersonalGmailStatus(owner, { recovery: true });

const verifyCandidate = async (input: Switch) => {
  if (!(await eligible(db, input.mailboxId, input.userId))) {
    throw new ORPCError("FORBIDDEN");
  }
  const url = serverEnv.MAIL_DISPATCH_URL;
  const secret = serverEnv.GMAIL_LIVE_SYNC_TOKEN_SECRET;
  if (!input.buildId || input.buildId !== availableBuild() || !url || !secret) {
    throw denied();
  }
  const body = JSON.stringify(
    personalGmailProbeSchema.parse({
      buildId: input.buildId,
      expiresAt: Date.now() + 30_000,
      purpose: "personal-gmail-readiness",
    })
  );
  const response = await fetch(url, {
    body,
    headers: {
      "content-type": "application/json",
      "x-mail-signature": await signMailPayload(body, secret),
    },
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (
    response?.status !== 204 ||
    response.headers.get("x-quieter-build") !== input.buildId
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        "The approved build is unavailable. Try again when it is back online.",
    });
  }
};

// Abandon a pause for staging and invalidate the review that requested it.
const cancelStagingSwitch = async (
  tx: DatabaseTransaction,
  { mailboxId, expectedEpoch, requestId }: Switch
) => {
  await tx
    .update(personalGmailOwnership)
    .set({
      epoch: expectedEpoch + 1,
      target: null,
      targetBuildId: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        ownershipKey(mailboxId),
        eq(personalGmailOwnership.epoch, expectedEpoch),
        eq(personalGmailOwnership.requestId, requestId),
        eq(personalGmailOwnership.owner, "production"),
        eq(personalGmailOwnership.target, "staging")
      )
    );
};
const reviewChanged = () =>
  new ORPCError("CONFLICT", {
    message:
      "Mailbox settings could not be verified. Review them again before switching.",
  });

const runPersonalGmailSwitch = async (
  input: Switch,
  verifyReview: VerifyReview | undefined,
  { recovery }: { recovery: boolean }
) => {
  // Recovery only returns to production, so it needs neither a working Gmail
  // grant nor the owner's operations access. The subject must still match.
  const access = {
    requireConnected: input.target === "staging",
    requirePlatformAdmin: !recovery,
  };
  const { mailboxId, userId, target, expectedEpoch, requestId, buildId } =
    input;
  if (!recovery && !(await hasPlatformOperationsAccess(userId))) {
    throw new ORPCError("FORBIDDEN");
  }
  if (target === "staging") {
    if (recovery) {
      throw new ORPCError("FORBIDDEN");
    }
    await verifyCandidate(input);
  }
  const paused = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, mailboxId, userId, access);
    const row = await lockOwner(tx, mailboxId, account.googleSubject);
    if (
      row.requestId === requestId &&
      row.target === null &&
      row.owner === target &&
      row.buildId === buildId
    ) {
      return false;
    }
    if (
      row.epoch !== expectedEpoch ||
      (target === "staging"
        ? !buildId || availableBuild() !== buildId
        : buildId !== null)
    ) {
      throw denied();
    }
    if (
      row.target === null &&
      row.owner === target &&
      row.buildId === buildId
    ) {
      return false;
    }
    if (
      row.target !== null &&
      target !== "production" &&
      (row.target !== target || row.targetBuildId !== buildId)
    ) {
      throw denied();
    }
    if (target === "production" && row.owner === "production") {
      // Cancelling a pause never hands the mailbox to a second writer. Its
      // original owner can resolve any timers that finished being scheduled.
      await tx
        .update(personalGmailOwnership)
        .set({
          epoch: row.epoch + 1,
          requestId,
          target: null,
          targetBuildId: null,
          updatedAt: new Date(),
        })
        .where(ownershipKey(mailboxId));
      return false;
    }
    if (target === "staging" && row.owner !== "production") {
      throw denied();
    }
    // On return, close admission first so new staging work cannot starve the drain.
    // The activation transaction still checks every lease and receipt.
    if (row.target === null && target === "staging") {
      const blockers = await readPersonalGmailBlockers(mailboxId, tx);
      if (blockers.length > 0) {
        throw denied();
      }
    }
    await tx
      .update(personalGmailOwnership)
      .set({ requestId, target, targetBuildId: buildId, updatedAt: new Date() })
      .where(ownershipKey(mailboxId));
    return true;
  });
  if (!paused) {
    const status = await readPersonalGmailStatus(input, { recovery });
    if (!recovery && !status) {
      throw new ORPCError("FORBIDDEN");
    }
    return status;
  }
  let matchesReview: Awaited<ReturnType<VerifyReview>> = null;
  if (target === "staging") {
    // No configuration edits can start while paused. Wait for older edits
    // to finish before comparing the rules and grants the owner reviewed.
    const pending = await blockingWork(db, mailboxId);
    if (pending.length > 0) {
      const status = await getPersonalGmailStatus(input);
      if (!status) {
        throw new ORPCError("FORBIDDEN");
      }
      return status;
    }
    if (!(await hasPlatformOperationsAccess(userId))) {
      throw new ORPCError("FORBIDDEN");
    }
    matchesReview = (await verifyReview?.().catch(() => null)) ?? null;
    if (matchesReview === null) {
      await db.transaction(async (tx) => {
        if (!(await hasPlatformOperationsAccess(userId, tx, { lock: true }))) {
          throw new ORPCError("FORBIDDEN");
        }
        await cancelStagingSwitch(tx, input);
      });
      throw reviewChanged();
    }
  }
  // Commit the pause before checking for operations that ran outside a DB transaction.
  const activation = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, mailboxId, userId, access);
    const row = await lockOwner(tx, mailboxId, account.googleSubject);
    if (row.requestId !== requestId) {
      if (
        row.target !== null ||
        row.owner !== target ||
        row.buildId !== buildId
      ) {
        throw denied();
      }
      return "settled";
    }
    if (row.target === null) {
      return "settled";
    }
    if (
      row.target !== target ||
      row.targetBuildId !== buildId ||
      row.epoch !== expectedEpoch ||
      (target === "staging" && buildId !== availableBuild())
    ) {
      throw denied();
    }
    // Recovery preserves dormant timers for the production clock. Active leases still drain.
    const blockers = await blockingWork(
      tx,
      mailboxId,
      recovery && row.owner === "staging"
    );
    if (blockers.length > 0) {
      return "settled";
    }
    // Disconnecting an account skips the pause so access is always revoked
    // immediately. It and every Action edit take the mailbox lock held here, so
    // each lands before this check or after activation.
    const reviewedAutomation =
      target === "staging" ? await matchesReview?.(tx) : null;
    if (target === "staging" && !reviewedAutomation) {
      await cancelStagingSwitch(tx, input);
      return "review-changed";
    }
    await tx
      .update(personalGmailOwnership)
      .set({
        buildId,
        epoch: row.epoch + 1,
        owner: target,
        reviewedAutomation,
        target: null,
        targetBuildId: null,
        updatedAt: new Date(),
      })
      .where(ownershipKey(mailboxId));
    const queued = await enqueueMailDispatch(tx, {
      kind: "gmail",
      mailboxId,
      tasks: [
        "sync",
        "fresh",
        "catchup",
        "actions",
        "importance",
        "memory",
        "reminders",
      ],
    });
    if (!queued) {
      throw new ORPCError("CONFLICT", {
        message:
          "Mail processing is paused. Restore dispatch before finishing the switch.",
      });
    }
    return "settled";
  });
  if (activation === "review-changed") {
    throw reviewChanged();
  }
  const status = await readPersonalGmailStatus(input, { recovery });
  if (!recovery && !status) {
    throw new ORPCError("FORBIDDEN");
  }
  return status;
};

export const switchPersonalGmail = async (
  input: Switch,
  verifyReview?: VerifyReview
) => await runPersonalGmailSwitch(input, verifyReview, { recovery: false });

export const recoverPersonalGmailToProduction = async (
  input: Omit<Switch, "buildId" | "target">
) =>
  await runPersonalGmailSwitch(
    { ...input, buildId: null, target: "production" },
    undefined,
    { recovery: true }
  );

export const withPersonalGmailOperation = async <T>(
  input: Operation,
  run: () => Promise<T>
): Promise<T> => {
  const { mailboxId, source } = input;
  const current = admitted.getStore();
  if (input.independent === true && current !== undefined) {
    // A deferred task can outlive the request that admitted it.
    return await admitted.run(
      undefined,
      async () => await withPersonalGmailOperation(input, run)
    );
  }
  if (
    current?.mailboxId === mailboxId &&
    current.open &&
    source !== "candidate"
  ) {
    if (current.route.kind === "candidate") {
      const live = await readLiveRoute(db, mailboxId, input.actorUserId);
      if (
        live.kind !== "candidate" ||
        live.buildId !== current.route.buildId ||
        live.epoch !== current.route.epoch
      ) {
        throw denied();
      }
    }
    return await run();
  }
  const account = await readConfiguredAccount(db, mailboxId, undefined, {
    requireConnected: false,
  });
  if (!account) {
    if (source === "candidate") {
      throw new ORPCError("FORBIDDEN");
    }
    const route = await getPersonalGmailRoute(mailboxId);
    if (route.kind !== "production") {
      throw denied();
    }
    return await run();
  }
  if (
    input.actorUserId !== undefined &&
    input.actorUserId !== account.ownerUserId
  ) {
    throw new ORPCError(source === "candidate" ? "FORBIDDEN" : "NOT_FOUND");
  }
  const ownerId = account.ownerUserId;
  if (!ownerId) {
    throw source === "candidate" ? new ORPCError("FORBIDDEN") : denied();
  }
  return await withDatabaseRequestLifetime(async () => {
    const { procedure } = input;
    const origin =
      source !== "background" &&
      procedure &&
      /^[a-zA-Z]+(?:\.[a-zA-Z]+)+$/u.test(procedure)
        ? (`${source}:${procedure}` as const)
        : source;
    const id = crypto.randomUUID();
    const route = await db.transaction(async (tx) => {
      const locked = await lockAccount(tx, mailboxId, ownerId, {
        requireConnected: source === "candidate",
        requirePlatformAdmin: source === "candidate",
      });
      const hasAccess =
        source === "candidate" ||
        (await hasPlatformOperationsAccess(ownerId, tx, { lock: true }));
      let state = await lockOwner(tx, mailboxId, account.googleSubject);
      // If approval was revoked during an outbound pause, the next production
      // admission can cancel it. Ownership never left production. Advance the
      // epoch so even an in-flight confirmation cannot finish that switch.
      if (
        state.owner === "production" &&
        state.target === "staging" &&
        (!hasAccess ||
          locked.status !== "connected" ||
          state.targetBuildId !== availableBuild())
      ) {
        [state] = await tx
          .update(personalGmailOwnership)
          .set({
            epoch: state.epoch + 1,
            target: null,
            targetBuildId: null,
            updatedAt: new Date(),
          })
          .where(ownershipKey(mailboxId))
          .returning();
      }
      const selected = routeFor(
        state,
        hasAccess && locked.status === "connected"
      );
      if (
        selected.kind === "paused" ||
        (source === "production" && selected.kind !== "production") ||
        (source === "candidate" &&
          (selected.kind !== "candidate" ||
            selected.epoch !== input.epoch ||
            selected.buildId !== input.buildId))
      ) {
        throw denied();
      }
      await tx
        .insert(personalGmailAdmission)
        .values({ epoch: state.epoch, id, mailboxId, source: origin });
      return selected;
    });
    const scope = { mailboxId, open: true, route };
    try {
      return await admitted.run(scope, async () => {
        if (route.kind === "candidate") {
          const { withPersonalGmailBilling } =
            await import("@quieter/billing/ai-reservation");
          return await withPersonalGmailBilling(mailboxId, run);
        }
        return await run();
      });
    } finally {
      scope.open = false;
      await db
        .delete(personalGmailAdmission)
        .where(
          and(
            eq(personalGmailAdmission.id, id),
            eq(personalGmailAdmission.mailboxId, mailboxId)
          )
        );
    }
  });
};
