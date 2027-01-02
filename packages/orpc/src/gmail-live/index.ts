import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  gmailCredential,
  gmailWatchState,
  mailbox,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq } from "drizzle-orm";

import { assertGmailAccessAllowed } from "../gmail-mailbox-access";
import { enqueueMailDispatch } from "../mail-dispatch";
import { signalGmailMailbox } from "../mailbox/gmail-mailbox-signal";
import { hasPlatformOperationsAccess } from "../operations-access";
import { startEpoch } from "./arrivals";
import { AUTHORITY_RETRY_MS, databaseAuthority } from "./authority";
import type {
  Authority,
  AuthorityStatus,
  HostedEnvironment,
} from "./authority";
import { productionAuthority } from "./remote";
import { isTeamActive } from "./team";

export type GmailLiveStatus =
  | {
      kind: "movable";
      here: HostedEnvironment;
      holder: HostedEnvironment;
      finishingBy: string | null;
      canMove: boolean;
    }
  | { kind: "production-only" }
  | { kind: "unknown" };

export type LiveOutcome<T> =
  | { kind: "ran"; value: T }
  | { kind: "elsewhere" }
  | { kind: "waiting"; retryAt: number };

const authorityFor = (here: HostedEnvironment): Authority => {
  if (here === "production") {
    return databaseAuthority(here);
  }
  const { QUIETER_GMAIL_LIVE_SECRET: secret, QUIETER_GMAIL_LIVE_URL: url } =
    serverEnv;
  if (!secret?.trim() || !url) {
    throw new ORPCError("SERVICE_UNAVAILABLE");
  }
  return productionAuthority({ secret, url });
};

const accountFor = async (mailboxId: string, userId?: string) => {
  const [account] = await db
    .select({
      organizationId: mailbox.organizationId,
      ownerUserId: mailbox.ownerUserId,
      provider: mailbox.provider,
      subject: gmailCredential.googleSubject,
    })
    .from(mailbox)
    .leftJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
    .where(
      and(
        eq(mailbox.id, mailboxId),
        userId === undefined ? undefined : eq(mailbox.ownerUserId, userId)
      )
    );
  return account ?? null;
};

export const releaseGmailLiveOnStagingDisconnect = async (subject: string) => {
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" ||
    serverEnv.QUIETER_SELF_HOSTED === true
  ) {
    return;
  }
  try {
    await authorityFor("staging").move({ subject, to: "production" });
  } catch (error) {
    if (
      error instanceof ORPCError &&
      (error.code === "BAD_REQUEST" || error.code === "FORBIDDEN")
    ) {
      return;
    }
    reportError(error, { operation: "gmail-live:disconnect" });
  }
};

const leavePermit = async (authority: Authority, permitId: string) => {
  try {
    await authority.leave({ permitId });
  } catch (error) {
    reportError(error, { operation: "gmail-live:leave" });
  }
};

export const withGmailLive = async <T>(
  mailboxId: string,
  run: () => Promise<T>,
  options?: { initializeEpoch?: boolean; requireInitializedEpoch?: boolean }
): Promise<LiveOutcome<T>> => {
  const here = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (here === "local" && serverEnv.QUIETER_SELF_HOSTED !== true) {
    return { kind: "ran", value: await run() };
  }
  const account = await accountFor(mailboxId);
  if (
    account?.organizationId &&
    (here === "staging" || account.provider !== "gmail")
  ) {
    try {
      if (!(await isTeamActive(account.organizationId))) {
        return { kind: "elsewhere" };
      }
    } catch (error) {
      reportError(error, { operation: "team-environment:enter" });
      return { kind: "waiting", retryAt: Date.now() + AUTHORITY_RETRY_MS };
    }
  }
  if (account === null || account.provider !== "gmail") {
    return { kind: "ran", value: await run() };
  }
  const { subject, ownerUserId } = account;
  if (!subject || !ownerUserId) {
    return { kind: "elsewhere" };
  }
  try {
    await assertGmailAccessAllowed(ownerUserId);
  } catch (error) {
    if (error instanceof ORPCError && error.code === "FORBIDDEN") {
      if (here === "staging") {
        void releaseGmailLiveOnStagingDisconnect(subject);
      }
      return { kind: "elsewhere" };
    }
    reportError(error, { operation: "gmail-live:enter" });
    return { kind: "waiting", retryAt: Date.now() + AUTHORITY_RETRY_MS };
  }
  if (here === "local" || serverEnv.QUIETER_SELF_HOSTED === true) {
    return { kind: "ran", value: await run() };
  }
  const permitId = crypto.randomUUID();
  let authority;
  let admission;
  try {
    authority = authorityFor(here);
    admission = await authority.enter({ permitId, subject });
  } catch (error) {
    if (authority) {
      void leavePermit(authority, permitId);
    }
    reportError(error, { operation: "gmail-live:enter" });
    return { kind: "waiting", retryAt: Date.now() + AUTHORITY_RETRY_MS };
  }
  if (admission.kind === "waiting" || admission.kind === "elsewhere") {
    return admission;
  }
  try {
    if (admission.kind === "granted") {
      if (options?.initializeEpoch !== false) {
        await startEpoch({ epoch: admission.epoch, mailboxId, ownerUserId });
      } else if (
        options?.requireInitializedEpoch === true &&
        admission.epoch > 0
      ) {
        const [watch] = await db
          .select({ liveEpoch: gmailWatchState.liveEpoch })
          .from(gmailWatchState)
          .where(eq(gmailWatchState.mailboxId, mailboxId));
        if ((watch?.liveEpoch ?? 0) < admission.epoch) {
          return { kind: "waiting", retryAt: Date.now() + AUTHORITY_RETRY_MS };
        }
      }
    }
    return { kind: "ran", value: await run() };
  } finally {
    if (admission.kind === "granted") {
      await leavePermit(authority, permitId);
    }
  }
};

export const withGmailLiveReadEffect = async (
  mailboxId: string,
  run: () => Promise<unknown>
) => {
  try {
    await withGmailLive(mailboxId, run, { initializeEpoch: false });
  } catch (error) {
    reportError(error, { operation: "gmail-live:read-effect" });
  }
};

type Owner = { mailboxId: string; userId: string };

const ownedSubject = async ({ mailboxId, userId }: Owner) => {
  const account = await accountFor(mailboxId, userId);
  if (!account?.subject || account.provider !== "gmail") {
    throw new ORPCError("NOT_FOUND");
  }
  await assertGmailAccessAllowed(userId);
  return account.subject;
};

const publicStatus = (
  here: HostedEnvironment,
  { canMove, finishingBy, holder }: AuthorityStatus
): GmailLiveStatus =>
  holder === "production" && !canMove
    ? { kind: "production-only" }
    : { canMove, finishingBy, here, holder, kind: "movable" };

const wakeLocalMailbox = async (mailboxId: string) => {
  const queued = await enqueueMailDispatch(db, {
    kind: "gmail",
    mailboxId,
    tasks: ["sync"],
  });
  if (!queued) {
    await signalGmailMailbox({ kind: "sync", mailboxId });
  }
};

export const readGmailLive = async (
  input: Owner
): Promise<GmailLiveStatus | null> => {
  const here = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (here === "local" || serverEnv.QUIETER_SELF_HOSTED === true) {
    return null;
  }
  const subject = await ownedSubject(input);
  if (
    here === "production" &&
    !(await hasPlatformOperationsAccess(input.userId))
  ) {
    return null;
  }
  try {
    const status = await authorityFor(here).read({ subject });
    if (here === "staging" && status.holder === "staging" && status.epoch > 0) {
      const [watch] = await db
        .select({ liveEpoch: gmailWatchState.liveEpoch })
        .from(gmailWatchState)
        .where(eq(gmailWatchState.mailboxId, input.mailboxId));
      if (status.epoch > (watch?.liveEpoch ?? 0)) {
        await wakeLocalMailbox(input.mailboxId);
      }
    }
    return publicStatus(here, status);
  } catch (error) {
    reportError(error, { operation: "gmail-live:read" });
    return { kind: "unknown" };
  }
};

export const moveGmailLive = async (
  input: Owner & { to: HostedEnvironment }
): Promise<GmailLiveStatus> => {
  const here = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (
    here === "local" ||
    serverEnv.QUIETER_SELF_HOSTED === true ||
    (here === "production" &&
      !(await hasPlatformOperationsAccess(input.userId)))
  ) {
    throw new ORPCError("FORBIDDEN");
  }
  const subject = await ownedSubject(input);
  const authority = authorityFor(here);
  const next = await authority.move({ subject, to: input.to });
  if (next.holder === here) {
    await wakeLocalMailbox(input.mailboxId);
  }
  return publicStatus(here, next);
};
