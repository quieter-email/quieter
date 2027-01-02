import { createHash, randomBytes } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { session as authSession, verification } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { and, eq, gt, like, lt } from "drizzle-orm";
import { z } from "zod";

import { startGmailOAuth } from "../mailbox/service";
import { connectorDisplayNames } from "./contracts";
import {
  connectionResult,
  desktopSetupOperation,
} from "./desktop-setup-contracts";
import type { ConnectionResult } from "./desktop-setup-contracts";
import { startConnectorOAuth } from "./service";

const SETUP_PATH = "/desktop/setup";
const KEY_PREFIX = "quieter-desktop-setup:";
const TTL_MS = 15 * 60 * 1000;
const ticketPattern = /^[A-Za-z0-9_-]{43}$/u;

const attemptSchema = z.object({
  browserSessionHash: z.string().optional(),
  desktopSessionId: z.string(),
  operation: desktopSetupOperation,
  result: connectionResult.optional(),
  userId: z.string(),
});

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const getSession = async (headers: Headers) => {
  const { auth } = await import("@quieter/auth");
  return await auth.api.getSession({
    headers,
    query: { disableCookieCache: true },
  });
};

const setupEnabled = (operation: z.infer<typeof desktopSetupOperation>) =>
  serverEnv.QUIETER_SELF_HOSTED !== true ||
  (serverEnv.QUIETER_SELF_HOST_BUSINESS === true &&
    serverEnv.QUIETER_SELF_HOST_DESKTOP === true &&
    operation.kind === "gmail");

const getAttempt = async (id: string) => {
  const [record] = await db
    .select()
    .from(verification)
    .where(
      and(
        eq(verification.id, KEY_PREFIX + id),
        gt(verification.expiresAt, new Date())
      )
    )
    .limit(1);
  if (record === undefined) {
    return null;
  }
  const attempt = attemptSchema.parse(JSON.parse(record.value));
  return setupEnabled(attempt.operation) ? { attempt, record } : null;
};

export const createDesktopSetup = async (input: {
  headers: Headers;
  operation: z.infer<typeof desktopSetupOperation>;
  userId: string;
}) => {
  if (!setupEnabled(input.operation)) {
    throw new ORPCError("NOT_FOUND");
  }
  const session = await getSession(input.headers);
  if (!session || session.user.id !== input.userId) {
    throw new ORPCError("UNAUTHORIZED");
  }
  const ticket = randomBytes(32).toString("base64url");
  const id = hash(ticket);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TTL_MS);
  await db
    .delete(verification)
    .where(
      and(
        like(verification.id, `${KEY_PREFIX}%`),
        lt(verification.expiresAt, now)
      )
    );
  await db.insert(verification).values({
    createdAt: now,
    expiresAt,
    id: KEY_PREFIX + id,
    identifier: KEY_PREFIX + id,
    updatedAt: now,
    value: JSON.stringify({
      desktopSessionId: session.session.id,
      operation: input.operation,
      userId: input.userId,
    } satisfies z.infer<typeof attemptSchema>),
  });
  return { expiresAt, id, path: `${SETUP_PATH}?ticket=${ticket}` };
};

export const getDesktopSetupResult = async (headers: Headers, id: string) => {
  const session = await getSession(headers);
  if (!session) {
    return "expired" as const;
  }
  const entry = await getAttempt(id);
  if (
    !entry ||
    session.user.id !== entry.attempt.userId ||
    session.session.id !== entry.attempt.desktopSessionId
  ) {
    return "expired" as const;
  }
  return entry.attempt.result ?? "pending";
};

export const inspectDesktopSetup = async (headers: Headers, ticket: string) => {
  if (!ticketPattern.test(ticket)) {
    return { status: "expired" } as const;
  }
  const session = await getSession(headers);
  if (!session) {
    return { status: "sign_in" } as const;
  }
  const entry = await getAttempt(hash(ticket));
  if (!entry || entry.attempt.browserSessionHash !== undefined) {
    return { status: "expired" } as const;
  }
  if (entry.attempt.userId !== session.user.id) {
    return { email: session.user.email, status: "wrong_user" } as const;
  }
  const { operation } = entry.attempt;
  return {
    email: session.user.email,
    provider:
      operation.kind === "gmail"
        ? "Gmail"
        : connectorDisplayNames[operation.provider],
    status: "ready",
  } as const;
};

export const recordDesktopSetupResult = async (
  headers: Headers,
  returnTo: string,
  result: ConnectionResult
) => {
  const target = new URL(returnTo, "https://quieter.invalid");
  const id = target.searchParams.get("attempt");
  if (target.pathname !== SETUP_PATH || !id || !/^[a-f0-9]{64}$/u.test(id)) {
    return;
  }
  const session = await getSession(headers);
  const entry = await getAttempt(id);
  if (
    !session ||
    !entry ||
    entry.attempt.userId !== session.user.id ||
    entry.attempt.browserSessionHash !== hash(session.session.id) ||
    entry.attempt.result !== undefined
  ) {
    return;
  }
  await db
    .update(verification)
    .set({
      updatedAt: new Date(),
      value: JSON.stringify({ ...entry.attempt, result }),
    })
    .where(
      and(
        eq(verification.id, entry.record.id),
        eq(verification.value, entry.record.value)
      )
    );
};

export const redeemDesktopSetup = async (headers: Headers, ticket: string) => {
  const session = await getSession(headers);
  if (!session || !ticketPattern.test(ticket)) {
    return null;
  }
  const id = hash(ticket);
  const entry = await getAttempt(id);
  if (
    !entry ||
    entry.attempt.userId !== session.user.id ||
    entry.attempt.browserSessionHash !== undefined
  ) {
    return null;
  }

  const [desktopSession] = await db
    .select({ id: authSession.id })
    .from(authSession)
    .where(
      and(
        eq(authSession.id, entry.attempt.desktopSessionId),
        eq(authSession.userId, session.user.id),
        gt(authSession.expiresAt, new Date())
      )
    )
    .limit(1);
  if (desktopSession === undefined) {
    return null;
  }

  const bound = {
    ...entry.attempt,
    browserSessionHash: hash(session.session.id),
  };
  const [claimed] = await db
    .update(verification)
    .set({ updatedAt: new Date(), value: JSON.stringify(bound) })
    .where(
      and(
        eq(verification.id, entry.record.id),
        eq(verification.value, entry.record.value),
        gt(verification.expiresAt, new Date())
      )
    )
    .returning({ id: verification.id });
  if (claimed === undefined) {
    return null;
  }

  const returnTo = `${SETUP_PATH}?attempt=${id}`;
  try {
    const { operation } = entry.attempt;
    return operation.kind === "gmail"
      ? await startGmailOAuth({
          ...operation,
          browserSessionId: session.session.id,
          returnTo,
          userId: session.user.id,
        })
      : await startConnectorOAuth({
          ...operation,
          desktopSetup: true,
          headers,
          returnTo,
          userId: session.user.id,
        });
  } catch (error) {
    await recordDesktopSetupResult(headers, returnTo, "error");
    throw error;
  }
};

export const getBrowserSetupResult = async (headers: Headers, id: string) => {
  const session = await getSession(headers);
  const entry = await getAttempt(id);
  if (
    !session ||
    !entry ||
    entry.attempt.userId !== session.user.id ||
    entry.attempt.browserSessionHash !== hash(session.session.id)
  ) {
    return "expired" as const;
  }
  return entry.attempt.result ?? "pending";
};
