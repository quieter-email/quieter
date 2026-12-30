import { db } from "@quieter/database/client";
import { member, stagingAccess, user } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { and, eq, exists, sql } from "drizzle-orm";

export const deploymentAccessError = () =>
  serverEnv.QUIETER_SELF_HOSTED === true
    ? {
        code: "OWNER_ACCESS_REQUIRED",
        message: "Sign in with the Google account configured for this site.",
      }
    : {
        code: "STAGING_ACCESS_REQUIRED",
        message: "This account does not have access to the test site.",
      };

type AccessDatabase = Pick<typeof db, "select">;

export const isDeploymentRestricted = () =>
  serverEnv.QUIETER_SELF_HOSTED === true ||
  serverEnv.QUIETER_DEPLOYMENT_ENV === "staging";

const approvedVerifiedUser = (database: AccessDatabase) => {
  const email = sql`lower(${user.email})`;
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    const owner = serverEnv.QUIETER_SELF_HOST_OWNER_EMAIL;
    return owner === undefined
      ? sql`false`
      : and(eq(user.emailVerified, true), eq(email, owner));
  }
  return and(
    eq(user.emailVerified, true),
    exists(
      database
        .select({ email: stagingAccess.email })
        .from(stagingAccess)
        .where(eq(stagingAccess.email, email))
    )
  );
};

/** Whether an address may request a sign-in link or create an account. */
export const isDeploymentEmailApproved = async (email: string) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return (
      email.trim().toLowerCase() === serverEnv.QUIETER_SELF_HOST_OWNER_EMAIL
    );
  }
  if (!isDeploymentRestricted()) {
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
  database: AccessDatabase = db,
  options?: { lock?: boolean }
) => {
  if (!isDeploymentRestricted()) {
    return true;
  }
  const query = database
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), approvedVerifiedUser(database)))
    .limit(1);
  const [approved] = await (options?.lock === true
    ? query.for("share")
    : query);
  return approved !== undefined;
};

/** Team API keys have no user, so they depend on an approved team owner. */
export const hasOrganizationDeploymentAccess = async (
  organizationId: string
) => {
  if (!isDeploymentRestricted()) {
    return true;
  }
  const [owner] = await db
    .select({ id: member.id })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(
        approvedVerifiedUser(db),
        eq(member.organizationId, organizationId),
        sql`'owner' = any(string_to_array(${member.role}, ','))`
      )
    )
    .limit(1);
  return owner !== undefined;
};
