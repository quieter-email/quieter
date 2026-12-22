import { AsyncLocalStorage } from "node:async_hooks";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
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
type Operation = Pick<
  typeof personalGmailAdmission.$inferInsert,
  "mailboxId" | "source"
> & {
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
  userId?: string
) => {
  const configured = subject();
  if (!configured) {
    return null;
  }
  const [credential] = await tx
    .select({
      googleSubject: gmailCredential.googleSubject,
      ownerUserId: mailbox.ownerUserId,
    })
    .from(gmailCredential)
    .innerJoin(mailbox, eq(mailbox.id, gmailCredential.mailboxId))
    .where(
      and(
        eq(gmailCredential.mailboxId, mailboxId),
        eq(gmailCredential.googleSubject, configured),
        eq(mailbox.provider, "gmail"),
        eq(mailbox.status, "connected"),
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
  { requirePlatformAdmin = true } = {}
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
  const account = requirePlatformAdmin
    ? await eligible(tx, mailboxId, userId, { lock: true })
    : await readConfiguredAccount(tx, mailboxId, userId);
  if (!account) {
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

const blockingWork = async (tx: DatabaseExecutor, mailboxId: string) => {
  const [pending] = await tx
    .select({ id: personalGmailAdmission.id })
    .from(personalGmailAdmission)
    .where(eq(personalGmailAdmission.mailboxId, mailboxId))
    .limit(1);
  const blockers = await readPersonalGmailBlockers(mailboxId, tx);
  if (pending !== undefined) {
    blockers.push(
      "A mailbox operation is still in progress. Wait for it to finish or review the operation."
    );
  }
  return blockers;
};

const readPersonalGmailStatus = async (
  { mailboxId, userId }: OwnerRequest,
  {
    includeBlockers = true,
    requirePlatformAdmin = true,
  }: { includeBlockers?: boolean; requirePlatformAdmin?: boolean } = {}
) => {
  const account = await readConfiguredAccount(db, mailboxId, userId);
  if (!account?.ownerUserId) {
    return null;
  }
  const hasAccess = await hasPlatformOperationsAccess(account.ownerUserId);
  if (requirePlatformAdmin && !hasAccess) {
    return null;
  }
  const row = await readPersonalGmailOwnership(db, mailboxId);
  const blockers = includeBlockers ? await blockingWork(db, mailboxId) : [];
  let phase: "active" | "switching" | "attention" = "active";
  if (row?.target) {
    phase = blockers.length > 0 ? "attention" : "switching";
  } else if (row !== null && routeFor(row, hasAccess).kind === "paused") {
    phase = "attention";
    blockers.push(
      hasAccess
        ? "The approved build is unavailable. Return to production."
        : "Platform operations access is revoked. Return to production."
    );
  }
  return {
    availableBuildId: availableBuild(),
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
) =>
  await readPersonalGmailStatus(owner, {
    includeBlockers,
    requirePlatformAdmin: true,
  });

export const getPersonalGmailRecoveryStatus = async (owner: OwnerRequest) =>
  await readPersonalGmailStatus(owner, {
    includeBlockers: true,
    requirePlatformAdmin: false,
  });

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
    redirect: "error",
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

const runPersonalGmailSwitch = async (
  input: Switch,
  verifyReview: (() => Promise<boolean>) | undefined,
  { requirePlatformAdmin }: { requirePlatformAdmin: boolean }
) => {
  const { mailboxId, userId, target, expectedEpoch, requestId, buildId } =
    input;
  if (requirePlatformAdmin && !(await hasPlatformOperationsAccess(userId))) {
    throw new ORPCError("FORBIDDEN");
  }
  if (target === "staging") {
    if (!requirePlatformAdmin) {
      throw new ORPCError("FORBIDDEN");
    }
    await verifyCandidate(input);
  }
  const paused = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, mailboxId, userId, {
      requirePlatformAdmin,
    });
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
    if (row.target === null) {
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
    const status = await readPersonalGmailStatus(input, {
      requirePlatformAdmin,
    });
    if (requirePlatformAdmin && !status) {
      throw new ORPCError("FORBIDDEN");
    }
    return status;
  }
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
    if ((await verifyReview?.().catch(() => false)) !== true) {
      await db.transaction(async (tx) => {
        if (!(await hasPlatformOperationsAccess(userId, tx, { lock: true }))) {
          throw new ORPCError("FORBIDDEN");
        }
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
      });
      throw new ORPCError("CONFLICT", {
        message:
          "Mailbox settings could not be verified. Review them again before switching.",
      });
    }
  }
  // Commit the pause before checking for operations that ran outside a DB transaction.
  await db.transaction(async (tx) => {
    const account = await lockAccount(tx, mailboxId, userId, {
      requirePlatformAdmin,
    });
    const row = await lockOwner(tx, mailboxId, account.googleSubject);
    if (row.requestId !== requestId) {
      if (
        row.target !== null ||
        row.owner !== target ||
        row.buildId !== buildId
      ) {
        throw denied();
      }
      return;
    }
    if (row.target === null) {
      return;
    }
    if (
      row.target !== target ||
      row.targetBuildId !== buildId ||
      row.epoch !== expectedEpoch ||
      (target === "staging" && buildId !== availableBuild())
    ) {
      throw denied();
    }
    const blockers = await blockingWork(tx, mailboxId);
    if (blockers.length > 0) {
      return;
    }
    await tx
      .update(personalGmailOwnership)
      .set({
        buildId,
        epoch: row.epoch + 1,
        owner: target,
        target: null,
        targetBuildId: null,
        updatedAt: new Date(),
      })
      .where(ownershipKey(mailboxId));
    await enqueueMailDispatch(tx, {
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
  });
  const status = await readPersonalGmailStatus(input, { requirePlatformAdmin });
  if (requirePlatformAdmin && !status) {
    throw new ORPCError("FORBIDDEN");
  }
  return status;
};

export const switchPersonalGmail = async (
  input: Switch,
  verifyReview?: () => Promise<boolean>
) =>
  await runPersonalGmailSwitch(input, verifyReview, {
    requirePlatformAdmin: true,
  });

export const recoverPersonalGmailToProduction = async (
  input: Omit<Switch, "buildId" | "target">
) =>
  await runPersonalGmailSwitch(
    { ...input, buildId: null, target: "production" },
    undefined,
    { requirePlatformAdmin: false }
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
  const account = await readConfiguredAccount(db, mailboxId);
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
  const id = crypto.randomUUID();
  const route = await db.transaction(async (tx) => {
    await lockAccount(tx, mailboxId, ownerId, {
      requirePlatformAdmin: source === "candidate",
    });
    const hasAccess =
      source === "candidate" ||
      (await hasPlatformOperationsAccess(ownerId, tx, { lock: true }));
    const state = await lockOwner(tx, mailboxId, account.googleSubject);
    const selected = routeFor(state, hasAccess);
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
      .values({ epoch: state.epoch, id, mailboxId, source });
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
};
