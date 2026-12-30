import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailDomain, mailDomainConnectAttempt } from "@quieter/database/schema";
import type { MailDomainMode } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq, gt, isNull } from "drizzle-orm";

import {
  buildDomainConnectApplyUrl,
  discoverDomainConnect,
  DOMAIN_CONNECT_STATE_TTL_MS,
  getDomainConnectService,
} from "./domain-connect";
import type { DomainConnectDiscovery } from "./domain-connect";
import {
  assertUserCanManageMailDomains,
  assertUserOrganizationMember,
} from "./service";
import { verifyMailDomainSetup } from "./verification";

const DOMAIN_CONNECT_DISCOVERY_CACHE_TTL_MS = 60_000;

const discoveryCache = new Map<
  string,
  {
    expiresAt: number;
    result: DomainConnectDiscovery;
  }
>();

const getCachedDomainConnectDiscovery = async (input: {
  configured: boolean;
  domain: string;
  mode: MailDomainMode;
}) => {
  const cacheKey = `${input.domain}\0${input.mode}\0${input.configured ? "1" : "0"}`;
  const cached = discoveryCache.get(cacheKey);
  if (cached !== undefined && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const result = await discoverDomainConnect(input);
  const now = Date.now();
  for (const [key, entry] of discoveryCache) {
    if (entry.expiresAt > now) {
      break;
    }
    discoveryCache.delete(key);
  }
  discoveryCache.delete(cacheKey);
  discoveryCache.set(cacheKey, {
    expiresAt: now + DOMAIN_CONNECT_DISCOVERY_CACHE_TTL_MS,
    result,
  });
  return result;
};

const getDomainConnectPrivateKey = () => {
  if (
    serverEnv.QUIETER_SELF_HOSTED === true ||
    serverEnv.QUIETER_DEPLOYMENT_ENV === "staging"
  ) {
    return null;
  }
  const encoded = serverEnv.DOMAIN_CONNECT_PRIVATE_KEY_B64;
  if (!encoded) {
    return null;
  }
  const privateKey = Buffer.from(encoded, "base64").toString("utf-8");
  return privateKey.includes("BEGIN PRIVATE KEY") ? privateKey : null;
};

const getDomainConnectReturnTo = (organizationId: string, domainId: string) => {
  const search = new URLSearchParams({
    domainId,
    organizationId,
    view: "domains",
  });
  return `/console?${search}`;
};

const getDomainForConnect = async (input: {
  domainId: string;
  organizationId: string;
}) => {
  const [domain] = await db
    .select({
      domain: mailDomain.domain,
      id: mailDomain.id,
      mode: mailDomain.mode,
      requiredDnsRecords: mailDomain.requiredDnsRecords,
    })
    .from(mailDomain)
    .where(
      and(
        eq(mailDomain.id, input.domainId),
        eq(mailDomain.organizationId, input.organizationId)
      )
    )
    .limit(1);
  if (domain === undefined) {
    throw new ORPCError("NOT_FOUND", {
      message: "Mail domain was not found in the active team.",
    });
  }
  return domain;
};

export const getDomainConnectAvailability = async (input: {
  domainId: string;
  organizationId: string;
  userId: string;
}) => {
  await assertUserOrganizationMember(input);
  const domain = await getDomainForConnect(input);
  return await getCachedDomainConnectDiscovery({
    configured: !!getDomainConnectPrivateKey() && !!serverEnv.BETTER_AUTH_URL,
    domain: domain.domain,
    mode: domain.mode,
  });
};

export const startDomainConnect = async (input: {
  domainId: string;
  organizationId: string;
  userId: string;
}) => {
  await assertUserCanManageMailDomains(input);
  const domain = await getDomainForConnect(input);
  const privateKey = getDomainConnectPrivateKey();
  const baseUrl = serverEnv.BETTER_AUTH_URL?.replace(/\/+$/u, "");
  if (!privateKey || !baseUrl) {
    throw new ORPCError("BAD_REQUEST", {
      message: "One-click DNS setup is not configured in this environment.",
    });
  }

  const discovery = await getCachedDomainConnectDiscovery({
    configured: true,
    domain: domain.domain,
    mode: domain.mode,
  });
  if (!discovery.available) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "This DNS provider does not support quieter one-click setup yet.",
    });
  }

  const state = randomUUID();
  const now = new Date();
  const service = getDomainConnectService(domain.mode);
  await db.insert(mailDomainConnectAttempt).values({
    callbackError: null,
    consumedAt: null,
    createdAt: now,
    domainId: domain.id,
    expiresAt: new Date(now.getTime() + DOMAIN_CONNECT_STATE_TTL_MS),
    id: state,
    mode: domain.mode,
    organizationId: input.organizationId,
    providerId: discovery.provider.id,
    providerName: discovery.provider.displayName,
    serviceId: service.id,
    status: "pending",
    templateVersion: service.version,
    updatedAt: now,
    userId: input.userId,
  });

  return {
    authorizationUrl: buildDomainConnectApplyUrl({
      callbackUrl: `${baseUrl}/api/domain-connect/callback?state=${encodeURIComponent(state)}`,
      domain: domain.domain,
      mode: domain.mode,
      privateKey,
      provider: discovery.provider,
      records: domain.requiredDnsRecords,
      state,
    }),
    providerName: discovery.provider.displayName,
  };
};

export const completeDomainConnect = async (input: {
  error: string | null;
  headers: Headers;
  state: string;
}) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "staging") {
    throw new ORPCError("NOT_FOUND");
  }
  const { auth } = await import("@quieter/auth");
  const session = await auth.api.getSession({ headers: input.headers });
  if (session?.user === undefined || session.session === undefined) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "Sign in before completing domain setup.",
    });
  }

  const [attempt] = await db
    .select()
    .from(mailDomainConnectAttempt)
    .where(eq(mailDomainConnectAttempt.id, input.state))
    .limit(1);
  const now = new Date();
  if (attempt === undefined || attempt.userId !== session.user.id) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This one-click DNS request is invalid.",
    });
  }

  await assertUserCanManageMailDomains({
    organizationId: attempt.organizationId,
    userId: session.user.id,
  });
  const domain = await getDomainForConnect({
    domainId: attempt.domainId,
    organizationId: attempt.organizationId,
  });
  const returnTo = getDomainConnectReturnTo(attempt.organizationId, domain.id);
  if (attempt.consumedAt !== null || domain.mode !== attempt.mode) {
    return { result: "failed" as const, returnTo };
  }
  if (attempt.expiresAt.getTime() <= now.getTime()) {
    await db
      .update(mailDomainConnectAttempt)
      .set({ status: "expired", updatedAt: now })
      .where(
        and(
          eq(mailDomainConnectAttempt.id, attempt.id),
          isNull(mailDomainConnectAttempt.consumedAt)
        )
      );
    return { result: "failed" as const, returnTo };
  }

  let callbackStatus: "returned" | "canceled" | "failed";
  if (input.error === null) {
    callbackStatus = "returned";
  } else if (
    input.error === "access_denied" ||
    input.error.startsWith("user_cancel")
  ) {
    callbackStatus = "canceled";
  } else {
    callbackStatus = "failed";
  }
  const [consumedAttempt] = await db
    .update(mailDomainConnectAttempt)
    .set({
      callbackError: input.error,
      consumedAt: now,
      status: callbackStatus,
      updatedAt: now,
    })
    .where(
      and(
        eq(mailDomainConnectAttempt.id, attempt.id),
        eq(mailDomainConnectAttempt.userId, session.user.id),
        isNull(mailDomainConnectAttempt.consumedAt),
        gt(mailDomainConnectAttempt.expiresAt, now)
      )
    )
    .returning({ id: mailDomainConnectAttempt.id });
  if (consumedAttempt === undefined) {
    return { result: "failed" as const, returnTo };
  }
  if (input.error !== null) {
    return { result: callbackStatus, returnTo };
  }

  try {
    const verification = await verifyMailDomainSetup({
      domainId: attempt.domainId,
      organizationId: attempt.organizationId,
    });
    return {
      result:
        verification.status === "verified"
          ? ("verified" as const)
          : ("needs_dns" as const),
      returnTo,
    };
  } catch (error) {
    reportError(error, { boundary: "domain-connect-verification" });
    return { result: "failed" as const, returnTo };
  }
};
