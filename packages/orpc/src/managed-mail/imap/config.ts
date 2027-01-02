import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

import { serverEnv } from "@quieter/env/server";
import { z } from "zod";

export const DEFAULT_MANAGED_IMAP_PORT = 993;
export const DEFAULT_MANAGED_IMAP_CREDENTIAL_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const DEFAULT_MANAGED_IMAP_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const MAX_ACTIVE_IMAP_CREDENTIALS_PER_USER_MAILBOX = 20;

export type ManagedImapEndpoint = {
  host: string;
  port: number;
};

export type ManagedImapRuntimeEnv = Pick<
  typeof serverEnv,
  | "IMAP_ACCESS_PAUSED"
  | "IMAP_CREDENTIAL_SECRET"
  | "IMAP_GATEWAY_TOKEN"
  | "IMAP_HOST"
  | "QUIETER_SELF_HOSTED"
  | "QUIETER_SELF_HOST_MANAGED"
>;

export type ManagedImapRuntimeConfig =
  | {
      available: false;
      endpoint: null;
      reason: "boot_disabled";
    }
  | {
      available: true;
      credentialSecret: string;
      endpoint: ManagedImapEndpoint;
      gatewayToken: string;
    };

const hostnameSchema = z.hostname();
const portPattern = /^[1-9]\d{0,4}$/u;
const dummyTokenDigest = createHash("sha256")
  .update("quieter.imap.gateway.dummy.v1")
  .digest();

const isValidHost = (host: string): boolean => {
  if (host === "" || /\s/u.test(host) || host.includes("/")) {
    return false;
  }
  if (isIP(host) !== 0) {
    return true;
  }
  return hostnameSchema.safeParse(host).success;
};

const parsePort = (rawPort: string): number | null => {
  if (!portPattern.test(rawPort)) {
    return null;
  }
  const port = Number(rawPort);
  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : null;
};

export const parseImapEndpoint = (
  rawHost: string | undefined
): ManagedImapEndpoint | null => {
  const trimmed = rawHost?.trim() ?? "";
  if (trimmed === "" || trimmed.includes("://") || /\s|\//u.test(trimmed)) {
    return null;
  }

  if (trimmed.startsWith("[")) {
    const closeIndex = trimmed.indexOf("]");
    if (closeIndex <= 1) {
      return null;
    }
    const host = trimmed.slice(1, closeIndex);
    if (isIP(host) !== 6) {
      return null;
    }
    const remainder = trimmed.slice(closeIndex + 1);
    if (remainder === "") {
      return { host, port: DEFAULT_MANAGED_IMAP_PORT };
    }
    if (!remainder.startsWith(":")) {
      return null;
    }
    const port = parsePort(remainder.slice(1));
    return port === null ? null : { host, port };
  }

  const firstColon = trimmed.indexOf(":");
  const lastColon = trimmed.lastIndexOf(":");
  if (firstColon !== -1 && firstColon === lastColon) {
    const host = trimmed.slice(0, firstColon);
    const port = parsePort(trimmed.slice(firstColon + 1));
    if (port === null || !isValidHost(host)) {
      return null;
    }
    return { host, port };
  }

  if (!isValidHost(trimmed)) {
    return null;
  }
  return { host: trimmed, port: DEFAULT_MANAGED_IMAP_PORT };
};

export const getManagedImapRuntimeConfig = (
  env: ManagedImapRuntimeEnv = serverEnv
): ManagedImapRuntimeConfig => {
  const endpoint = parseImapEndpoint(env.IMAP_HOST);
  const credentialSecret = env.IMAP_CREDENTIAL_SECRET?.trim() ?? "";
  const gatewayToken = env.IMAP_GATEWAY_TOKEN?.trim() ?? "";
  if (
    env.IMAP_ACCESS_PAUSED === true ||
    (env.QUIETER_SELF_HOSTED === true &&
      (env.QUIETER_SELF_HOST_MANAGED !== true ||
        env.IMAP_ACCESS_PAUSED !== false ||
        credentialSecret === gatewayToken)) ||
    endpoint === null ||
    credentialSecret === "" ||
    gatewayToken === ""
  ) {
    return {
      available: false,
      endpoint: null,
      reason: "boot_disabled",
    };
  }
  return {
    available: true,
    credentialSecret,
    endpoint,
    gatewayToken,
  };
};

export const verifyImapGatewayToken = (
  presentedToken: string | null | undefined,
  env: Pick<typeof serverEnv, "IMAP_GATEWAY_TOKEN"> = serverEnv
): boolean => {
  const configuredToken = env.IMAP_GATEWAY_TOKEN?.trim() ?? "";
  const candidate = presentedToken ?? "";
  const actualDigest = createHash("sha256").update(candidate).digest();
  const expectedDigest =
    configuredToken === ""
      ? dummyTokenDigest
      : createHash("sha256").update(configuredToken).digest();
  const matches = timingSafeEqual(actualDigest, expectedDigest);
  return configuredToken !== "" && candidate !== "" && matches;
};

export const isAuthenticatedImapGateway = (request: Request): boolean => {
  const authorization = request.headers.get("authorization") ?? "";
  return (
    authorization.startsWith("Bearer ") &&
    verifyImapGatewayToken(authorization.slice(7))
  );
};
