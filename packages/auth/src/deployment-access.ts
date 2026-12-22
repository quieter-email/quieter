import { db } from "@quieter/database/client";
import { member, stagingAccess, user } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { and, eq, sql } from "drizzle-orm";

export const DEPLOYMENT_ACCESS_ERROR = {
  code: "STAGING_ACCESS_REQUIRED",
  message: "This account does not have access to the test site.",
} as const;

type AccessDatabase = Pick<typeof db, "select">;

const isRestricted = () => serverEnv.QUIETER_DEPLOYMENT_ENV === "staging";

const approvedVerifiedUser = and(
  eq(stagingAccess.email, sql`lower(${user.email})`),
  eq(user.emailVerified, true)
);

/** Whether an address may request a sign-in link or create an account. */
export const isDeploymentEmailApproved = async (email: string) => {
  if (!isRestricted()) {
    return true;
  }
  const [approved] = await db
    .select({ email: stagingAccess.email })
    .from(stagingAccess)
    .where(eq(stagingAccess.email, email.trim().toLowerCase()))
    .limit(1);
  return approved !== undefined;
};

/** Read on every use, so removing an approval ends existing access at once. */
export const hasDeploymentAccess = async (
  userId: string,
  database: AccessDatabase = db
) => {
  if (!isRestricted()) {
    return true;
  }
  const [approved] = await database
    .select({ id: user.id })
    .from(user)
    .innerJoin(stagingAccess, approvedVerifiedUser)
    .where(eq(user.id, userId))
    .limit(1);
  return approved !== undefined;
};

/** Team API keys have no user, so they depend on an approved team owner. */
export const hasOrganizationDeploymentAccess = async (
  organizationId: string
) => {
  if (!isRestricted()) {
    return true;
  }
  const [owner] = await db
    .select({ id: member.id })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .innerJoin(stagingAccess, approvedVerifiedUser)
    .where(
      and(
        eq(member.organizationId, organizationId),
        sql`'owner' = any(string_to_array(${member.role}, ','))`
      )
    )
    .limit(1);
  return owner !== undefined;
};
