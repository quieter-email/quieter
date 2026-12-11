import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { ManagedImapCredentialScope } from "@quieter/database/schema";

const IMAP_PASSWORD_PREFIX = "qimap";
const IMAP_SESSION_PREFIX = "qimaps";

const IMAP_PASSWORD_DOMAIN = "quieter.imap.password.v1";
const IMAP_SESSION_DOMAIN = "quieter.imap.session.v1";

const LOOKUP_ID_BYTES = 12;
const PASSWORD_SECRET_BYTES = 24;
const SESSION_SECRET_BYTES = 32;

const PASSWORD_PATTERN =
  /^qimap\.(?<lookupId>[A-Za-z0-9_-]{16})\.(?<secret>[A-Za-z0-9_-]{32})$/u;
const SESSION_TOKEN_PATTERN =
  /^qimaps\.(?<lookupId>[A-Za-z0-9_-]{16})\.(?<secret>[A-Za-z0-9_-]{43})$/u;
const HEX_SHA256_PATTERN = /^[\da-f]{64}$/u;

const DUMMY_DIGEST_BUFFER = Buffer.alloc(32, 0x5a);
const DUMMY_DIGEST_HEX = DUMMY_DIGEST_BUFFER.toString("hex");

export type ManagedImapPasswordBinding = {
  lookupId: string;
  mailboxEmailAddress: string;
  mailboxId: string;
  organizationId: string;
  scope: ManagedImapCredentialScope;
  userId: string;
};

export type ManagedImapSessionBinding = ManagedImapPasswordBinding & {
  credentialId: string;
};

export const generateManagedImapPassword = () => {
  const lookupId = randomBytes(LOOKUP_ID_BYTES).toString("base64url");
  const secret = randomBytes(PASSWORD_SECRET_BYTES).toString("base64url");
  return {
    lookupId,
    password: `${IMAP_PASSWORD_PREFIX}.${lookupId}.${secret}`,
    secret,
  };
};

export const parseManagedImapPassword = (
  password: string
): { lookupId: string; secret: string } | null => {
  const groups = PASSWORD_PATTERN.exec(password)?.groups;
  if (groups?.lookupId === undefined || groups.secret === undefined) {
    return null;
  }
  return { lookupId: groups.lookupId, secret: groups.secret };
};

export const generateManagedImapSessionToken = () => {
  const lookupId = randomBytes(LOOKUP_ID_BYTES).toString("base64url");
  const secret = randomBytes(SESSION_SECRET_BYTES).toString("base64url");
  return {
    lookupId,
    secret,
    sessionToken: `${IMAP_SESSION_PREFIX}.${lookupId}.${secret}`,
  };
};

export const parseManagedImapSessionToken = (
  sessionToken: string
): { lookupId: string; secret: string } | null => {
  const groups = SESSION_TOKEN_PATTERN.exec(sessionToken)?.groups;
  if (groups?.lookupId === undefined || groups.secret === undefined) {
    return null;
  }
  return { lookupId: groups.lookupId, secret: groups.secret };
};

export const computeImapPasswordVerifier = (
  secretKey: string,
  binding: ManagedImapPasswordBinding,
  rawSecret: string
): string =>
  createHmac("sha256", secretKey)
    .update(IMAP_PASSWORD_DOMAIN)
    .update("\0")
    .update(binding.lookupId)
    .update("\0")
    .update(binding.userId)
    .update("\0")
    .update(binding.organizationId)
    .update("\0")
    .update(binding.mailboxId)
    .update("\0")
    .update(binding.mailboxEmailAddress)
    .update("\0")
    .update(binding.scope)
    .update("\0")
    .update(rawSecret)
    .digest("hex");

export const computeImapSessionVerifier = (
  secretKey: string,
  binding: ManagedImapSessionBinding,
  rawSecret: string
): string =>
  createHmac("sha256", secretKey)
    .update(IMAP_SESSION_DOMAIN)
    .update("\0")
    .update(binding.lookupId)
    .update("\0")
    .update(binding.credentialId)
    .update("\0")
    .update(binding.userId)
    .update("\0")
    .update(binding.organizationId)
    .update("\0")
    .update(binding.mailboxId)
    .update("\0")
    .update(binding.mailboxEmailAddress)
    .update("\0")
    .update(binding.scope)
    .update("\0")
    .update(rawSecret)
    .digest("hex");

export const timingSafeEqualHexDigest = (
  actualHex: string,
  expectedHex: string
): boolean => {
  const actualValid = HEX_SHA256_PATTERN.test(actualHex);
  const expectedValid = HEX_SHA256_PATTERN.test(expectedHex);
  const actualBuffer = actualValid
    ? Buffer.from(actualHex, "hex")
    : DUMMY_DIGEST_BUFFER;
  const expectedBuffer = expectedValid
    ? Buffer.from(expectedHex, "hex")
    : DUMMY_DIGEST_BUFFER;
  const equal = timingSafeEqual(actualBuffer, expectedBuffer);
  return actualValid && expectedValid && equal;
};

export const verifyImapPassword = (
  secretKey: string,
  binding: ManagedImapPasswordBinding,
  rawSecret: string,
  storedVerifier: string
): boolean => {
  const computed = computeImapPasswordVerifier(secretKey, binding, rawSecret);
  return timingSafeEqualHexDigest(computed, storedVerifier);
};

export const verifyImapSessionToken = (
  secretKey: string,
  binding: ManagedImapSessionBinding,
  rawSecret: string,
  storedVerifier: string
): boolean => {
  const computed = computeImapSessionVerifier(secretKey, binding, rawSecret);
  return timingSafeEqualHexDigest(computed, storedVerifier);
};

export const runDummyPasswordVerification = (
  secretKey: string,
  candidate: string
): void => {
  const computed = computeImapPasswordVerifier(
    secretKey,
    {
      lookupId: "dummy-lookup-id0",
      mailboxEmailAddress: "dummy@invalid.example",
      mailboxId: "dummy-mailbox",
      organizationId: "dummy-org",
      scope: "read_only",
      userId: "dummy-user",
    },
    candidate
  );
  timingSafeEqualHexDigest(computed, DUMMY_DIGEST_HEX);
};

export const runDummySessionVerification = (
  secretKey: string,
  candidate: string
): void => {
  const computed = computeImapSessionVerifier(
    secretKey,
    {
      credentialId: "dummy-credential",
      lookupId: "dummy-lookup-id0",
      mailboxEmailAddress: "dummy@invalid.example",
      mailboxId: "dummy-mailbox",
      organizationId: "dummy-org",
      scope: "read_only",
      userId: "dummy-user",
    },
    candidate
  );
  timingSafeEqualHexDigest(computed, DUMMY_DIGEST_HEX);
};
