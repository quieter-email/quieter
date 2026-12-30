/** Only the tables and columns that decide plan limits. */
export const planCapacitySchema = `
CREATE TABLE "user" ("id" text PRIMARY KEY);
CREATE TABLE "organization" (
  "id" text PRIMARY KEY,
  "billingOwnerUserId" text,
  "billingDeletionRequestedAt" timestamp
);
CREATE TABLE "teamEnvironment" (
  "organizationId" text PRIMARY KEY,
  "holder" text NOT NULL
);
CREATE TABLE "member" (
  "id" text PRIMARY KEY,
  "organizationId" text NOT NULL,
  "userId" text NOT NULL,
  "role" text NOT NULL
);
CREATE TABLE "mailbox" (
  "id" text PRIMARY KEY,
  "provider" text NOT NULL,
  "organizationId" text,
  "ownerUserId" text
);
CREATE TABLE "mailDomain" ("id" text PRIMARY KEY, "organizationId" text NOT NULL);
CREATE TABLE "agentInbox" (
  "id" text PRIMARY KEY,
  "organizationId" text NOT NULL,
  "mailboxId" text,
  "retiredAt" timestamp,
  "expiresAt" timestamp
);
CREATE TABLE "agentCredential" (
  "id" text PRIMARY KEY,
  "memberId" text NOT NULL,
  "organizationId" text NOT NULL,
  "userId" text NOT NULL,
  "revokedAt" timestamp,
  "expiresAt" timestamp
);
CREATE TABLE "apikey" (
  "id" text PRIMARY KEY,
  "referenceId" text NOT NULL,
  "enabled" boolean DEFAULT true,
  "expiresAt" timestamp
);
CREATE TABLE "rateLimitBucket" (
  "key" text PRIMARY KEY,
  "count" integer NOT NULL,
  "expiresAt" timestamp NOT NULL,
  "windowStart" timestamp NOT NULL
);
CREATE TABLE "billingAccountSettings" (
  "userId" text PRIMARY KEY,
  "deletionRequestedAt" timestamp
);
CREATE TABLE "billingEntitlementOverride" (
  "id" text PRIMARY KEY,
  "userId" text NOT NULL,
  "plan" text NOT NULL,
  "revokedAt" timestamp,
  "expiresAt" timestamp,
  "updatedAt" timestamp NOT NULL
);
CREATE TABLE "billingSubscription" (
  "cancelAtPeriodEnd" boolean,
  "createdAt" timestamp,
  "currentPeriodEnd" timestamp,
  "currentPeriodStart" timestamp,
  "id" text PRIMARY KEY,
  "lastReconciliationFailureAt" timestamp,
  "metadata" jsonb,
  "organizationId" text,
  "periodCreditAmountCents" integer,
  "plan" text,
  "provider" text,
  "providerCustomerId" text,
  "providerModifiedAt" timestamp,
  "providerProductId" text,
  "providerSubscriptionId" text,
  "scope" text,
  "status" text,
  "updatedAt" timestamp,
  "userId" text
);
`;
