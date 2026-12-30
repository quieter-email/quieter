import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailboxPersonalContextOwner } from "@quieter/database/mailbox-ownership";
import {
  account,
  gmailCredential,
  mailbox,
  member,
  organization,
  user,
} from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, asc, eq } from "drizzle-orm";

import { assertAgentMailboxAccess } from "../mail-agent/access";
import type { StarterMailActionSelection } from "../mail-agent/contracts";
import {
  installStarterMailActions,
  prepareStarterMailActions,
} from "../mail-agent/quick-actions";
import { assertUserCanManageOrganizationSettings } from "../mail-domain/service";
import { MAILBOX_PROVIDER_GMAIL } from "../mailbox/access";
import { listAccessibleMailboxState } from "../mailbox/service";

const GOOGLE_IDENTITY_PROVIDER_ID = "google";

const listUserOrganizations = async (
  userId: string,
  client: Pick<typeof db, "select"> = db
) =>
  await client
    .select({ id: organization.id, name: organization.name, role: member.role })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(organization.name), asc(organization.id));

const getSetupState = async (organizationId: string | null, userId: string) => {
  const [gmailMailboxes, managedMailboxes] = await Promise.all([
    db
      .select({ emailAddress: mailbox.emailAddress, id: mailbox.id })
      .from(mailbox)
      .innerJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
      .where(
        and(
          eq(mailbox.ownerUserId, userId),
          eq(mailbox.status, "connected"),
          eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
        )
      )
      .orderBy(asc(mailbox.createdAt)),
    organizationId === null
      ? []
      : listAccessibleMailboxState({ userId }).then(({ groups }) =>
          (
            groups.find((group) => group.organizationId === organizationId)
              ?.mailboxes ?? []
          )
            .filter((record) => record.provider === "managed")
            .map(({ emailAddress, id }) => ({ emailAddress, id }))
        ),
  ]);

  return { gmailMailboxes, managedMailboxes };
};

const hasGoogleIdentity = async (userId: string) => {
  const [linkedAccount] = await db
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, GOOGLE_IDENTITY_PROVIDER_ID)
      )
    )
    .limit(1);

  return linkedAccount !== undefined;
};

export const getOnboardingState = async (
  userId: string,
  requestedOrganizationId?: string
) => {
  const [currentUser] = await db
    .select({
      email: user.email,
      name: user.name,
      onboardingCompletedAt: user.onboardingCompletedAt,
      termsAcceptedAt: user.termsAcceptedAt,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (currentUser === undefined) {
    return null;
  }

  const [organizations, googleLinked] = await Promise.all([
    listUserOrganizations(userId),
    hasGoogleIdentity(userId),
  ]);

  const organizationId =
    organizations.find(({ id }) => id === requestedOrganizationId)?.id ??
    (organizations.length === 1 ? organizations[0]?.id : undefined) ??
    null;
  const { gmailMailboxes, managedMailboxes } = await getSetupState(
    organizationId,
    userId
  );
  const starterActionMailboxes = await Promise.all(
    [...gmailMailboxes, ...managedMailboxes].map(async (candidate) => {
      try {
        const access = await assertAgentMailboxAccess({
          mailboxId: candidate.id,
          userId,
        });
        return access.status === "connected"
          ? { ...candidate, canDraft: access.canSaveDraft && !access.shared }
          : null;
      } catch (error) {
        if (
          error instanceof ORPCError &&
          (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")
        ) {
          return null;
        }
        throw error;
      }
    })
  );

  const accessibleIds = new Set(
    starterActionMailboxes.map((candidate) => candidate?.id)
  );
  return {
    email: currentUser.email,
    gmailMailboxes: gmailMailboxes.filter(({ id }) => accessibleIds.has(id)),
    googleEmail: googleLinked ? currentUser.email : null,
    hasAcceptedTerms:
      currentUser.termsAcceptedAt !== null &&
      currentUser.termsAcceptedAt !== undefined,
    isComplete:
      currentUser.onboardingCompletedAt !== null &&
      currentUser.termsAcceptedAt !== null,
    managedMailboxes,
    name: currentUser.name,
    organizationId,
    organizations,
    starterActionMailboxes: starterActionMailboxes.filter(
      (candidate) => candidate !== null
    ),
  };
};

export const completeOnboarding = async (input: {
  defaultWorkspace?: "mail" | "console";
  name: string;
  starterActions?: StarterMailActionSelection;
  team?: { id: string; name: string };
  termsVersion: string;
  userId: string;
}) => {
  const now = new Date();
  const trimmedName = input.name.trim();
  const starterActions = input.starterActions
    ? await prepareStarterMailActions({
        ...input.starterActions,
        userId: input.userId,
      })
    : null;

  await db.transaction(async (transaction) => {
    const [currentUser] = await transaction
      .select({
        onboardingCompletedAt: user.onboardingCompletedAt,
        termsAcceptedAt: user.termsAcceptedAt,
      })
      .from(user)
      .where(eq(user.id, input.userId))
      .limit(1)
      .for("update");

    if (currentUser === undefined) {
      throw new ORPCError("UNAUTHORIZED");
    }
    if (
      currentUser.onboardingCompletedAt !== null &&
      currentUser.termsAcceptedAt !== null
    ) {
      return;
    }

    if (starterActions) {
      await installStarterMailActions(transaction, starterActions);
    }

    await transaction
      .update(user)
      .set({
        defaultWorkspace: input.defaultWorkspace,
        name: trimmedName,
        onboardingCompletedAt: now,
        termsAcceptedAt: currentUser.termsAcceptedAt ?? now,
        ...(currentUser.termsAcceptedAt === null
          ? { termsAcceptedVersion: input.termsVersion }
          : {}),
        updatedAt: now,
      })
      .where(eq(user.id, input.userId));

    if (input.team !== undefined) {
      const { id, name } = input.team;
      await assertUserCanManageOrganizationSettings(
        { organizationId: id, userId: input.userId },
        transaction
      );
      await transaction
        .update(organization)
        .set({ name, updatedAt: now })
        .where(eq(organization.id, id));
    }
  });
  try {
    const connectedMailboxes = await db
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(
        and(
          eq(mailbox.status, "connected"),
          eq(mailboxPersonalContextOwner, input.userId)
        )
      );
    const { queueMailboxMemoryBootstrap } =
      await import("../ai-memory-capture");
    const results = await Promise.allSettled(
      connectedMailboxes.map(async (selected) => {
        await queueMailboxMemoryBootstrap({
          mailboxId: selected.id,
          userId: input.userId,
        });
      })
    );
    for (const result of results) {
      if (result.status !== "rejected") {
        continue;
      }
      const error: unknown = result.reason;
      if (
        error instanceof ORPCError &&
        (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")
      ) {
        continue;
      }
      reportError(new Error("Recent mail learning could not be queued."), {
        operation: "onboarding:queue-mail-memory",
      });
    }
  } catch {
    reportError(new Error("Recent mail learning could not be queued."), {
      operation: "onboarding:queue-mail-memory",
    });
  }
};
