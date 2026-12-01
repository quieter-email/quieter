import { defaultKeyHasher } from "@better-auth/api-key";
import {
  assertLocalMailApiFixtureDatabase,
  db,
  withRequestDatabaseClient,
} from "@quieter/database/client";
import {
  apikey,
  billingEntitlementOverride,
  mailDomain,
  member,
  organization,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { eq } from "drizzle-orm";

import { ORGANIZATION_API_KEY_CONFIG_ID } from "../src/organization-api-key.ts";

if (
  serverEnv.QUIETER_DEPLOYMENT_ENV !== "local" ||
  serverEnv.QUIETER_LOCAL_MAIL_TRANSPORT !== "fixture" ||
  serverEnv.QUIETER_LOCAL_BILLING_BYPASS === true
) {
  throw new Error(
    "Enable the local mail transport fixture with billing bypass disabled."
  );
}
assertLocalMailApiFixtureDatabase();

const id = "local-mail-api-fixture";
const domain = "mail-api.example.test";
const now = new Date();
const key = await defaultKeyHasher("quieter_fixture-local");
await withRequestDatabaseClient(async () => {
  await db.transaction(async (tx) => {
    await tx
      .insert(user)
      .values({
        createdAt: now,
        email: `owner@${domain}`,
        emailVerified: true,
        id,
        name: "Local Mail API fixture",
        updatedAt: now,
      })
      .onConflictDoNothing();
    await tx
      .insert(organization)
      .values({
        createdAt: now,
        id,
        name: "Local Mail API fixture",
        slug: id,
      })
      .onConflictDoNothing();
    await tx
      .insert(member)
      .values({
        createdAt: now,
        id,
        organizationId: id,
        role: "owner",
        userId: id,
      })
      .onConflictDoNothing();
    await tx
      .update(organization)
      .set({ billingOwnerUserId: id })
      .where(eq(organization.id, id));
    await tx
      .insert(billingEntitlementOverride)
      .values({
        createdAt: now,
        id,
        plan: "pro",
        reason: "Synthetic API fixture",
        updatedAt: now,
        userId: id,
      })
      .onConflictDoNothing();
    await tx
      .insert(mailDomain)
      .values({
        createdAt: now,
        domain,
        id,
        mailFromDomain: `bounce.${domain}`,
        mode: "send_only",
        organizationId: id,
        requiredDnsRecords: [],
        status: "verified",
        updatedAt: now,
        verifiedAt: now,
      })
      .onConflictDoNothing();
    await tx
      .insert(apikey)
      .values({
        configId: ORGANIZATION_API_KEY_CONFIG_ID,
        createdAt: now,
        enabled: true,
        id,
        key,
        name: "Local Mail API fixture",
        prefix: "quieter_",
        referenceId: id,
        updatedAt: now,
      })
      .onConflictDoNothing();
  });
});
