import { createHash } from "node:crypto";

import {
  requestAccountDeletion,
  withOrganizationDeletion,
} from "@quieter/billing/lifecycle";
import { db } from "@quieter/database/client";
import { blocksMailboxOwnerDeparture } from "@quieter/database/mailbox-ownership";
import {
  billingAccountSettings,
  gmailCredential,
  invitation,
  mailObjectCleanup,
  mailbox,
  managedMailMessage,
  member,
  organization,
  organizationApiMailMessage,
  organizationMailSendIdempotency,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { signMailPayload } from "@quieter/mail/updates";
import { reportError } from "@quieter/observability";
import { APIError } from "better-auth/api";
import { and, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

type AuthUser = typeof user.$inferSelect;

type UserIdentity = Pick<AuthUser, "email" | "id" | "name">;

type EnsureUserOrganizationStateResult = {
  organizationIds: string[];
};

export const assertOrganizationLifecycleOpen = async (input: {
  organizationId?: string;
  userId?: string;
}) => {
  if (input.userId !== undefined) {
    const [settings] = await db
      .select({ closing: billingAccountSettings.deletionRequestedAt })
      .from(billingAccountSettings)
      .where(eq(billingAccountSettings.userId, input.userId));
    if (settings?.closing !== null && settings?.closing !== undefined) {
      throw new APIError("BAD_REQUEST", {
        message:
          "Your account is closing. Finish deleting it before creating or joining a team.",
      });
    }
  }
  if (input.organizationId !== undefined) {
    const [team] = await db
      .select({ closing: organization.billingDeletionRequestedAt })
      .from(organization)
      .where(eq(organization.id, input.organizationId));
    if (team?.closing !== null && team?.closing !== undefined) {
      throw new APIError("BAD_REQUEST", {
        message: "This team is closing and cannot accept new members.",
      });
    }
  }
};

const getUserOrganizationIds = async (
  client: Pick<typeof db, "select">,
  userId: string
) => {
  const organizationRows = await client
    .select({ organizationId: member.organizationId })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId));

  return organizationRows.map((row) => row.organizationId);
};

const createDefaultOrganizationSlug = (currentUser: UserIdentity) => {
  const slug = currentUser.name
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036F]/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 40);
  const normalizedName = slug.length > 0 ? slug : "team";
  const shortId = createHash("sha256")
    .update(currentUser.id)
    .digest("hex")
    .slice(0, 6);

  return `${normalizedName}-${shortId}`;
};

export const ensureUserOrganizationState = async (
  currentUser: UserIdentity
): Promise<EnsureUserOrganizationStateResult> =>
  await db.transaction(async (transaction) => {
    await transaction.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    const [provisioningState] = await transaction
      .select({
        defaultOrganizationProvisioned: user.defaultOrganizationProvisioned,
        email: user.email,
        id: user.id,
        name: user.name,
      })
      .from(user)
      .where(eq(user.id, currentUser.id));
    if (provisioningState === undefined) {
      throw new Error("Team provisioning requires an existing account.");
    }
    let persistedUser = provisioningState;
    if (!persistedUser.defaultOrganizationProvisioned) {
      const [lockedUser] = await transaction
        .select()
        .from(user)
        .where(eq(user.id, currentUser.id))
        .for("update");
      if (lockedUser === undefined) {
        throw new Error("Team provisioning requires an existing account.");
      }
      persistedUser = lockedUser;
    }

    let organizationIds = await getUserOrganizationIds(
      transaction,
      persistedUser.id
    );
    if (!persistedUser.defaultOrganizationProvisioned) {
      if (organizationIds.length === 0) {
        const now = new Date();
        const slug = createDefaultOrganizationSlug(persistedUser);
        const organizationId = crypto.randomUUID();
        const values = {
          createdAt: now,
          id: organizationId,
          name: "Personal",
          slug,
          updatedAt: now,
        };
        const [createdOrganization] = await transaction
          .insert(organization)
          .values(values)
          .onConflictDoNothing({ target: organization.slug })
          .returning({ id: organization.id });
        if (createdOrganization === undefined) {
          await transaction.insert(organization).values({
            ...values,
            slug: `${slug}-${crypto.randomUUID()}`,
          });
        }
        await transaction.insert(member).values({
          createdAt: now,
          id: crypto.randomUUID(),
          organizationId,
          role: "owner",
          userId: persistedUser.id,
        });
        await transaction
          .update(organization)
          .set({
            billingOwnerChangedAt: now,
            billingOwnerUserId: persistedUser.id,
          })
          .where(eq(organization.id, organizationId));
        organizationIds = [organizationId];
      }
      await transaction
        .update(user)
        .set({ defaultOrganizationProvisioned: true })
        .where(eq(user.id, persistedUser.id));
    }

    await transaction
      .update(mailbox)
      .set({
        divisionId: null,
        organizationId: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(mailbox.ownerUserId, persistedUser.id),
          eq(mailbox.provider, "gmail"),
          isNotNull(mailbox.organizationId),
          sql`not exists (select 1 from ${member} where
        ${member.organizationId} = ${mailbox.organizationId}
        and ${member.userId} = ${persistedUser.id})`
        )
      );
    return { organizationIds };
  });

export const assertCanDeleteAccount = async (userId: string) => {
  const failure = await requestAccountDeletion(userId);
  if (failure !== null) {
    throw new APIError("BAD_REQUEST", { message: failure });
  }
};

export const cleanupOrganizationsForDeletedUser = async (userId: string) => {
  await assertCanDeleteAccount(userId);
  await db.transaction(async (tx) => {
    await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, userId))
      .for("update");
    await tx.delete(invitation).where(eq(invitation.inviterId, userId));
    await tx.delete(member).where(eq(member.userId, userId));
  });
};

export const assertCanChangeFundingMembership = async (input: {
  organizationId: string;
  userId: string;
}) => {
  const [team] = await db
    .select({ payerId: organization.billingOwnerUserId })
    .from(organization)
    .where(eq(organization.id, input.organizationId));
  if (team?.payerId === input.userId) {
    throw new APIError("BAD_REQUEST", {
      message:
        "Another team owner must accept taking over billing before the current payer can leave, be removed, or lose the owner role.",
    });
  }
};

/** Undoes a team whose creator could not become its payer. */
export const deleteUnfundedOrganization = async (organizationId: string) => {
  await db
    .delete(organization)
    .where(
      and(
        eq(organization.id, organizationId),
        isNull(organization.billingOwnerUserId)
      )
    );
};

/** Keeps people outside the team from spending its daily invitation allowance. */
export const assertCanInviteToOrganization = async (input: {
  organizationId: string;
  userId: string;
}) => {
  const [inviter] = await db
    .select({ role: member.role })
    .from(member)
    .where(
      and(
        eq(member.organizationId, input.organizationId),
        eq(member.userId, input.userId)
      )
    )
    .limit(1);
  if (
    inviter === undefined ||
    !inviter.role
      .split(",")
      .some((role) => role === "owner" || role === "admin")
  ) {
    throw new APIError("FORBIDDEN", {
      message: "Only team owners and admins can invite people.",
    });
  }
};

type RawMailObjectProvider = "r2" | "s3";

const createManagedMailObjectClient = async (input: {
  provider: RawMailObjectProvider;
}) => {
  const region = serverEnv.AWS_REGION ?? serverEnv.AWS_DEFAULT_REGION;

  const { DeleteObjectCommand, S3Client } = await import("@aws-sdk/client-s3");
  let endpoint = serverEnv.R2_ENDPOINT;
  if (!endpoint && serverEnv.R2_ACCOUNT_ID) {
    endpoint = `https://${serverEnv.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  }
  const accessKeyId = serverEnv.R2_ACCESS_KEY_ID;
  const secretAccessKey = serverEnv.R2_SECRET_ACCESS_KEY;

  if (input.provider === "r2") {
    if (!(!!endpoint && !!accessKeyId && !!secretAccessKey)) {
      throw new Error("Managed mail cleanup is temporarily unavailable.");
    }
    return {
      DeleteObjectCommand,
      client: new S3Client({
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
        endpoint,
        region: "auto",
      }),
    };
  }

  if (!region) {
    throw new Error("Managed mail cleanup is temporarily unavailable.");
  }

  return {
    DeleteObjectCommand,
    client: new S3Client({ region }),
  };
};

const deleteUntrackedManagedMailObject = async (input: {
  bucket: string;
  key: string;
  provider: RawMailObjectProvider;
}) => {
  const { DeleteObjectCommand, client } =
    await createManagedMailObjectClient(input);

  await client.send(
    new DeleteObjectCommand({
      Bucket: input.bucket,
      Key: input.key,
    })
  );
};

export const cleanupMailboxesForDeletedOrganization = async (
  organizationId: string,
  options: { deletingUserId?: string } = {}
) => {
  const deletion = await withOrganizationDeletion(
    organizationId,
    async (transaction) => {
      await transaction.execute(
        sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
      );
      const [lockedOrganization] = await transaction
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.id, organizationId))
        .for("update");
      if (lockedOrganization === undefined) {
        return [];
      }
      if (options.deletingUserId !== undefined) {
        const [otherMember] = await transaction
          .select({ id: member.id })
          .from(member)
          .where(
            and(
              eq(member.organizationId, organizationId),
              ne(member.userId, options.deletingUserId)
            )
          )
          .limit(1);
        if (otherMember !== undefined) {
          throw new APIError("BAD_REQUEST", {
            message:
              "Transfer billing for shared teams to another owner before deleting your account.",
          });
        }
      }

      const managedMessages = await transaction
        .select({
          rawObjectBucket: managedMailMessage.rawObjectBucket,
          rawObjectKey: managedMailMessage.rawObjectKey,
          rawObjectProvider: managedMailMessage.rawObjectProvider,
          s3Bucket: managedMailMessage.s3Bucket,
          s3Key: managedMailMessage.s3Key,
        })
        .from(managedMailMessage)
        .innerJoin(mailbox, eq(mailbox.id, managedMailMessage.mailboxId))
        .where(
          and(
            eq(mailbox.organizationId, organizationId),
            eq(mailbox.provider, "managed")
          )
        );
      const objectsByKey = new Map<
        string,
        { bucket: string; key: string; provider: RawMailObjectProvider }
      >();

      for (const message of managedMessages) {
        if (
          message.rawObjectProvider !== null &&
          message.rawObjectProvider !== undefined &&
          message.rawObjectBucket !== null &&
          message.rawObjectBucket !== undefined &&
          message.rawObjectBucket !== "" &&
          message.rawObjectKey !== null &&
          message.rawObjectKey !== undefined &&
          message.rawObjectKey !== ""
        ) {
          objectsByKey.set(
            `${message.rawObjectProvider}\0${message.rawObjectBucket}\0${message.rawObjectKey}`,
            {
              bucket: message.rawObjectBucket,
              key: message.rawObjectKey,
              provider: message.rawObjectProvider,
            }
          );
        }
        if (
          message.s3Bucket !== null &&
          message.s3Bucket !== undefined &&
          message.s3Bucket !== "" &&
          message.s3Key !== null &&
          message.s3Key !== undefined &&
          message.s3Key !== ""
        ) {
          objectsByKey.set(`s3\0${message.s3Bucket}\0${message.s3Key}`, {
            bucket: message.s3Bucket,
            key: message.s3Key,
            provider: "s3",
          });
        }
      }

      if (options.deletingUserId !== undefined) {
        await transaction
          .delete(mailbox)
          .where(
            and(
              eq(mailbox.organizationId, organizationId),
              eq(mailbox.provider, "gmail"),
              eq(mailbox.ownerUserId, options.deletingUserId)
            )
          );
      }
      await transaction
        .update(mailbox)
        .set({
          divisionId: null,
          organizationId: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(mailbox.organizationId, organizationId),
            eq(mailbox.provider, "gmail")
          )
        );

      if (objectsByKey.size > 0) {
        const now = new Date();
        await transaction
          .insert(mailObjectCleanup)
          .values(
            [...objectsByKey.values()].map((object) => ({
              ...object,
              createdAt: now,
              id: crypto.randomUUID(),
              notBefore: now,
            }))
          )
          .onConflictDoNothing({
            target: [
              mailObjectCleanup.provider,
              mailObjectCleanup.bucket,
              mailObjectCleanup.key,
            ],
          });
      }

      await transaction
        .delete(mailbox)
        .where(
          and(
            eq(mailbox.organizationId, organizationId),
            eq(mailbox.provider, "managed")
          )
        );

      if (options.deletingUserId !== undefined) {
        await transaction
          .delete(organization)
          .where(
            and(
              eq(organization.id, organizationId),
              eq(organization.billingOwnerUserId, options.deletingUserId)
            )
          );
      }

      return [...objectsByKey.values()];
    }
  );
  if (deletion.status === "blocked") {
    throw new APIError("BAD_REQUEST", { message: deletion.blocker });
  }

  await Promise.all(
    deletion.resources.map(async (object) => {
      try {
        const [otherReference] = await db
          .select({ id: managedMailMessage.id })
          .from(managedMailMessage)
          .where(
            object.provider === "s3"
              ? or(
                  and(
                    eq(managedMailMessage.rawObjectProvider, object.provider),
                    eq(managedMailMessage.rawObjectBucket, object.bucket),
                    eq(managedMailMessage.rawObjectKey, object.key)
                  ),
                  and(
                    eq(managedMailMessage.s3Bucket, object.bucket),
                    eq(managedMailMessage.s3Key, object.key)
                  )
                )
              : and(
                  eq(managedMailMessage.rawObjectProvider, object.provider),
                  eq(managedMailMessage.rawObjectBucket, object.bucket),
                  eq(managedMailMessage.rawObjectKey, object.key)
                )
          )
          .limit(1);

        if (otherReference !== undefined) {
          return;
        }
        const [apiReference] = await db
          .select({ id: organizationApiMailMessage.id })
          .from(organizationApiMailMessage)
          .where(
            and(
              eq(organizationApiMailMessage.rawObjectProvider, object.provider),
              eq(organizationApiMailMessage.rawObjectBucket, object.bucket),
              eq(organizationApiMailMessage.rawObjectKey, object.key)
            )
          )
          .limit(1);
        if (apiReference !== undefined) {
          return;
        }
        const [sendReference] = await db
          .select({ id: organizationMailSendIdempotency.id })
          .from(organizationMailSendIdempotency)
          .where(
            and(
              eq(
                organizationMailSendIdempotency.rawObjectProvider,
                object.provider
              ),
              eq(
                organizationMailSendIdempotency.rawObjectBucket,
                object.bucket
              ),
              eq(organizationMailSendIdempotency.rawObjectKey, object.key)
            )
          )
          .limit(1);
        if (sendReference !== undefined) {
          return;
        }
        await deleteUntrackedManagedMailObject(object);
        await db
          .delete(mailObjectCleanup)
          .where(
            and(
              eq(mailObjectCleanup.provider, object.provider),
              eq(mailObjectCleanup.bucket, object.bucket),
              eq(mailObjectCleanup.key, object.key)
            )
          );
      } catch (error) {
        reportError(error, { operation: "organization:mail-object-cleanup" });
      }
    })
  );
};

export const prepareAccountDeletion = async (userId: string) => {
  await assertCanDeleteAccount(userId);
  const connections =
    serverEnv.QUIETER_DEPLOYMENT_ENV === "staging"
      ? await db
          .select({ subject: gmailCredential.googleSubject })
          .from(mailbox)
          .innerJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
          .where(
            and(eq(mailbox.ownerUserId, userId), eq(mailbox.provider, "gmail"))
          )
      : [];
  const fundedTeams = await db
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.billingOwnerUserId, userId));
  for (const team of fundedTeams) {
    await cleanupMailboxesForDeletedOrganization(team.id, {
      deletingUserId: userId,
    });
  }
  return connections.map(({ subject }) => subject);
};

export const releaseDeletedGmailConnections = async (subjects: string[]) => {
  const { QUIETER_GMAIL_LIVE_SECRET: secret, QUIETER_GMAIL_LIVE_URL: url } =
    serverEnv;
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" || subjects.length === 0) {
    return;
  }
  if (!secret?.trim() || !url) {
    reportError(new Error("Gmail live handoff is not configured."), {
      operation: "gmail-live:account-deletion",
    });
    return;
  }
  await Promise.all(
    subjects.map(async (subject) => {
      try {
        const body = JSON.stringify({
          call: "move",
          expiresAt: Date.now() + 30_000,
          purpose: "gmail-live",
          subject,
          to: "production",
        });
        const response = await fetch(url, {
          body,
          headers: {
            "content-type": "application/json",
            "x-mail-signature": await signMailPayload(body, secret),
          },
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(10_000),
        });
        if (
          !response.ok &&
          response.status !== 400 &&
          response.status !== 403
        ) {
          throw new Error("Gmail live handoff failed.");
        }
      } catch (error) {
        reportError(error, { operation: "gmail-live:account-deletion" });
      }
    })
  );
};

export const detachGmailAfterTeamExit = async (input: {
  organizationId: string;
  userId: string;
}) => {
  await db
    .update(mailbox)
    .set({
      divisionId: null,
      organizationId: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(mailbox.organizationId, input.organizationId),
        eq(mailbox.provider, "gmail"),
        eq(mailbox.ownerUserId, input.userId),
        sql`not exists (select 1 from ${member} where
      ${member.organizationId} = ${input.organizationId}
      and ${member.userId} = ${input.userId})`
      )
    );
};

export const assertCanRemoveOrganizationMember = async (input: {
  organizationId: string;
  userId: string;
}) => {
  const [ownedMailbox] = await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.organizationId, input.organizationId),
        eq(mailbox.provider, "managed"),
        blocksMailboxOwnerDeparture(input.userId)
      )
    )
    .limit(1);
  if (ownedMailbox !== undefined) {
    throw new APIError("BAD_REQUEST", {
      message:
        "Assign another mailbox owner and remove this person’s owner access before removing them from the team.",
    });
  }
};

export const assertCanLeaveOrganization = async (
  currentUser: UserIdentity,
  organizationId: string,
  options: { deleting?: boolean } = {}
) => {
  const organizationState = await ensureUserOrganizationState(currentUser);

  if (!organizationState.organizationIds.includes(organizationId)) {
    throw new APIError("BAD_REQUEST", {
      message: "You are not a member of that organization.",
    });
  }

  if (organizationState.organizationIds.length <= 1) {
    throw new APIError("BAD_REQUEST", {
      message: "Create another team before leaving your only team.",
    });
  }
  if (options.deleting !== true) {
    await assertCanChangeFundingMembership({
      organizationId,
      userId: currentUser.id,
    });
    await assertCanRemoveOrganizationMember({
      organizationId,
      userId: currentUser.id,
    });
  }
};

export const assertCanDeleteOrganization = async (
  currentUser: UserIdentity,
  organizationId: string
) => {
  await assertCanLeaveOrganization(currentUser, organizationId, {
    deleting: true,
  });

  const organizationMembers = await db
    .select({ userId: member.userId })
    .from(member)
    .where(eq(member.organizationId, organizationId));

  await Promise.all(
    organizationMembers.map(async (organizationMember) => {
      const organizationIds = await getUserOrganizationIds(
        db,
        organizationMember.userId
      );
      if (organizationIds.length <= 1) {
        throw new APIError("BAD_REQUEST", {
          message:
            "Every member must belong to another team before this team can be deleted.",
        });
      }
    })
  );
};
