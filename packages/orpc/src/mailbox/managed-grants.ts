import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { inboundMailDomainReady } from "@quieter/database/mail-domain-state";
import type {
  MailboxAccessMode,
  MailboxGrantRole,
} from "@quieter/database/schema";
import {
  mailbox,
  mailboxAutomationSettings,
  mailboxDivisionGrant,
  mailboxGrant,
  mailDomain,
  member,
  organizationDivision,
  organizationDivisionMember,
  organizationMailboxPreferences,
  user,
} from "@quieter/database/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { assertDomainBillingAccess } from "../mail-domain/billing";
import { listMailUpdateRecipients } from "../mail-updates";
import { assertOrganizationManager } from "../organization/divisions";
import {
  getAuthorizedManagedMailbox,
  getStrongestMailboxGrantRole,
  MAILBOX_PROVIDER_MANAGED,
} from "./access";
import {
  effectiveMailboxPreference,
  mailboxPreferenceOverrides,
  managedMailboxPreferenceDefaultsJoin,
  organizationMailboxPreferenceDefaults,
} from "./preference-values";
import {
  canonicalizeMailboxSwitcherOrder,
  getUserMailboxPreferences,
} from "./preferences";

const normalizeEmailAddress = (emailAddress: string) =>
  emailAddress.trim().toLowerCase();

const getManagedMailboxRecord = async (
  mailboxId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const [record] = await database
    .select({
      accessMode: mailbox.accessMode,
      displayName: mailbox.displayName,
      divisionId: mailbox.divisionId,
      emailAddress: mailbox.emailAddress,
      id: mailbox.id,
      organizationId: mailbox.organizationId,
      ownerUserId: mailbox.managedOwnerUserId,
    })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.id, mailboxId),
        eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
      )
    )
    .limit(1);

  if (record === undefined || record.organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "Managed mailbox not found." });
  }

  return { ...record, organizationId: record.organizationId };
};

const assertDivisionBelongsToOrganization = async (
  divisionId: string | null | undefined,
  organizationId: string,
  database: Pick<typeof db, "select"> = db
) => {
  if (!divisionId) {
    return;
  }
  const [division] = await database
    .select({ id: organizationDivision.id })
    .from(organizationDivision)
    .where(
      and(
        eq(organizationDivision.id, divisionId),
        eq(organizationDivision.organizationId, organizationId)
      )
    )
    .limit(1);

  if (division === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Division must belong to the managed mailbox team.",
    });
  }
};

const managedMailboxAddressSchema = z
  .object({
    domain: z.string().trim().pipe(z.hostname()).optional(),
    emailAddress: z.email().optional(),
    receiveWholeDomain: z.boolean().optional(),
  })
  .superRefine(({ domain, emailAddress, receiveWholeDomain }, ctx) => {
    if ((domain === undefined) === (emailAddress === undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "Choose an email address or a whole domain.",
      });
    } else if (domain !== undefined && receiveWholeDomain !== true) {
      ctx.addIssue({
        code: "custom",
        message: "Enable receiving mail for the whole domain.",
        path: ["receiveWholeDomain"],
      });
    }
  });

export const createManagedMailboxInputSchema =
  managedMailboxAddressSchema.safeExtend({
    accessMode: z.enum(["private", "shared"]).optional(),
    displayName: z.string().trim().max(120).nullable().optional(),
    divisionId: z.string().trim().min(1).nullable().optional(),
    includeApiSentMessages: z.boolean().optional(),
    organizationId: z.string().trim().min(1),
    ownerUserId: z.string().trim().min(1).nullish(),
  });

export const createManagedMailbox = async (
  input: z.infer<typeof createManagedMailboxInputSchema> & { userId: string }
) => {
  await assertOrganizationManager({
    organizationId: input.organizationId,
    userId: input.userId,
  });
  const parsed = managedMailboxAddressSchema.safeParse(input);
  if (!parsed.success) {
    throw new ORPCError("BAD_REQUEST", {
      message: parsed.error.issues[0]?.message,
    });
  }
  if (input.receiveWholeDomain === true) {
    await assertDomainBillingAccess(input.organizationId);
  }
  const accessMode = input.accessMode ?? "shared";
  if (accessMode === "private") {
    if (input.receiveWholeDomain === true) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Whole-domain mail must go to a shared inbox.",
      });
    }
    if (!input.ownerUserId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose a team member who owns this private mailbox.",
      });
    }
    if (input.divisionId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Private mailboxes cannot belong to a division.",
      });
    }
  }
  if (
    accessMode === "shared" &&
    input.ownerUserId !== null &&
    input.ownerUserId !== undefined
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Shared inboxes do not have an individual owner.",
    });
  }
  const ownerId = accessMode === "private" ? (input.ownerUserId ?? null) : null;

  await assertDivisionBelongsToOrganization(
    accessMode === "private" ? null : input.divisionId,
    input.organizationId
  );
  const emailAddress = normalizeEmailAddress(
    parsed.data.emailAddress ?? `*@${parsed.data.domain}`
  );
  const domain = emailAddress.split("@")[1] ?? "";

  const mailboxId = randomUUID();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    const [receivingDomain] = await tx
      .select({
        catchAllMailboxId: mailDomain.catchAllMailboxId,
        id: mailDomain.id,
      })
      .from(mailDomain)
      .where(
        and(
          eq(mailDomain.domain, domain),
          eq(mailDomain.organizationId, input.organizationId),
          inboundMailDomainReady
        )
      )
      .limit(1)
      .for("update");
    if (receivingDomain === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Mailboxes require a verified domain with incoming mail enabled.",
      });
    }
    if (
      input.receiveWholeDomain === true &&
      receivingDomain.catchAllMailboxId !== null
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "Another mailbox already receives every address at this domain.",
      });
    }

    const creatorMembership = await assertOrganizationManager(
      { organizationId: input.organizationId, userId: input.userId },
      tx
    );
    const [lockedCreatorMembership] = await tx
      .select({ role: member.role })
      .from(member)
      .where(
        and(
          eq(member.id, creatorMembership.id),
          eq(member.organizationId, input.organizationId),
          eq(member.userId, input.userId)
        )
      )
      .for("share");
    if (
      lockedCreatorMembership === undefined ||
      !["admin", "owner"].includes(lockedCreatorMembership.role)
    ) {
      throw new ORPCError("FORBIDDEN", {
        message: "Only team owners and admins can manage divisions.",
      });
    }

    let managerMemberId = creatorMembership.id;
    if (ownerId !== null) {
      const [ownerMembership] = await tx
        .select({ id: member.id })
        .from(member)
        .where(
          and(
            eq(member.userId, ownerId),
            eq(member.organizationId, input.organizationId)
          )
        )
        .limit(1)
        .for("key share");
      if (ownerMembership === undefined) {
        throw new ORPCError("BAD_REQUEST", {
          message: "The mailbox owner must be a member of this team.",
        });
      }
      managerMemberId = ownerMembership.id;
    }
    const [createdMailbox] = await tx
      .insert(mailbox)
      .values({
        accessMode,
        createdAt: now,
        displayName: input.displayName ? input.displayName.trim() : null,
        divisionId: ownerId === null ? (input.divisionId ?? null) : null,
        emailAddress,
        id: mailboxId,
        includeApiSentMessages: input.includeApiSentMessages ?? false,
        includeApiSentMessagesOverride: input.includeApiSentMessages,
        managedOwnerUserId: ownerId,
        organizationId: input.organizationId,
        provider: MAILBOX_PROVIDER_MANAGED,
        status: "connected",
        updatedAt: now,
      })
      .onConflictDoNothing({ target: mailbox.emailAddress })
      .returning({ id: mailbox.id });
    if (createdMailbox === undefined) {
      throw new ORPCError("CONFLICT", {
        message:
          parsed.data.domain === undefined
            ? "A mailbox already uses this address."
            : "A mailbox already exists for the whole domain. You can turn on catch-all delivery in the domain settings.",
      });
    }
    // Shared mailboxes start with their creator; private mailboxes start with
    // exactly one user, the assigned owner.
    await tx.insert(mailboxGrant).values({
      createdAt: now,
      id: randomUUID(),
      mailboxId,
      memberId: managerMemberId,
      role: "manager",
      updatedAt: now,
      userId: ownerId ?? input.userId,
    });
    if (input.receiveWholeDomain === true) {
      await tx
        .update(mailDomain)
        .set({
          catchAllMailboxId: mailboxId,
          inboundRouteChangedAt: now,
          updatedAt: now,
        })
        .where(eq(mailDomain.id, receivingDomain.id));
    }
  });
  return { mailboxId };
};

const assertManagedMailboxConfigurator = async (
  mailboxId: string,
  userId: string,
  database: Pick<typeof db, "select"> = db
) => {
  const selectedMailbox = await getManagedMailboxRecord(mailboxId, database);
  try {
    await getAuthorizedManagedMailbox(
      {
        mailboxId,
        requiredRoles: ["manager"],
        userId,
      },
      database
    );
    return selectedMailbox;
  } catch (error) {
    if (!(error instanceof ORPCError)) {
      throw error;
    }
  }

  await assertOrganizationManager(
    {
      organizationId: selectedMailbox.organizationId,
      userId,
    },
    database
  );

  return selectedMailbox;
};

const managedMailboxGrantCounts = {
  directGrantCount: sql<number>`(
    select count(*) from ${mailboxGrant}
    join ${member} on ${member.id} = ${mailboxGrant.memberId}
      and ${member.userId} = ${mailboxGrant.userId}
      and ${member.organizationId} = ${mailbox.organizationId}
    where ${mailboxGrant.mailboxId} = ${mailbox.id}
  )`.mapWith(Number),
  divisionGrantCount: sql<number>`(
    select count(*) from ${mailboxDivisionGrant}
    where ${mailboxDivisionGrant.mailboxId} = ${mailbox.id}
  )`.mapWith(Number),
};

export const listManagedMailboxAdministration = async (input: {
  organizationId: string;
  userId: string;
}) => {
  await assertOrganizationManager(input);
  const [records, preferences] = await Promise.all([
    db
      .select({
        accessMode: mailbox.accessMode,
        catchAllDomain: mailDomain.domain,
        displayName: mailbox.displayName,
        divisionId: mailbox.divisionId,
        divisionName: organizationDivision.name,
        emailAddress: mailbox.emailAddress,
        id: mailbox.id,
        ownerUserId: mailbox.managedOwnerUserId,
        status: mailbox.status,
        ...managedMailboxGrantCounts,
      })
      .from(mailbox)
      .leftJoin(
        organizationDivision,
        eq(organizationDivision.id, mailbox.divisionId)
      )
      .leftJoin(mailDomain, eq(mailDomain.catchAllMailboxId, mailbox.id))
      .where(
        and(
          eq(mailbox.organizationId, input.organizationId),
          eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
        )
      )
      .orderBy(asc(mailbox.emailAddress)),
    getUserMailboxPreferences(input.userId),
  ]);
  const order = canonicalizeMailboxSwitcherOrder(
    [
      {
        id: input.organizationId,
        mailboxes: records,
        organizationId: input.organizationId,
      },
    ],
    preferences.mailboxSwitcherOrder
  );
  const recordsById = new Map(records.map((record) => [record.id, record]));
  return {
    mailboxes: order.mailboxIdsByGroupId[input.organizationId].flatMap(
      (mailboxId) => {
        const record = recordsById.get(mailboxId);
        return record === undefined ? [] : [record];
      }
    ),
  };
};

export const listDomainCatchAllTargets = async (input: {
  domainId: string;
  organizationId: string;
  userId: string;
}) => {
  await assertOrganizationManager(input);
  const mailboxes = await db
    .select({
      catchAllDomain: sql<
        string | null
      >`case when ${mailDomain.catchAllMailboxId} = ${mailbox.id} then ${mailDomain.domain} end`,
      emailAddress: mailbox.emailAddress,
      id: mailbox.id,
      ...managedMailboxGrantCounts,
    })
    .from(mailDomain)
    .innerJoin(
      mailbox,
      and(
        eq(mailbox.organizationId, mailDomain.organizationId),
        eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED),
        eq(mailbox.accessMode, "shared"),
        sql`lower(split_part(${mailbox.emailAddress}, '@', -1)) = ${mailDomain.domain}`
      )
    )
    .where(
      and(
        eq(mailDomain.id, input.domainId),
        eq(mailDomain.organizationId, input.organizationId)
      )
    )
    .orderBy(asc(mailbox.emailAddress));
  return { mailboxes };
};

export const getManagedMailboxDetails = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  const selectedMailbox = await assertManagedMailboxConfigurator(
    input.mailboxId,
    input.userId
  );
  const [
    directGrants,
    divisionGrants,
    inheritedGrants,
    ownerProfile,
    selectedDivision,
    catchAllDomain,
    preferenceRows,
  ] = await Promise.all([
    db
      .select({
        email: user.email,
        name: user.name,
        role: mailboxGrant.role,
        userId: user.id,
      })
      .from(mailboxGrant)
      .innerJoin(
        member,
        and(
          eq(member.id, mailboxGrant.memberId),
          eq(member.userId, mailboxGrant.userId),
          eq(member.organizationId, selectedMailbox.organizationId)
        )
      )
      .innerJoin(user, eq(user.id, mailboxGrant.userId))
      .where(eq(mailboxGrant.mailboxId, input.mailboxId)),
    db
      .select({
        divisionId: organizationDivision.id,
        divisionName: organizationDivision.name,
        role: mailboxDivisionGrant.role,
      })
      .from(mailboxDivisionGrant)
      .innerJoin(
        organizationDivision,
        eq(organizationDivision.id, mailboxDivisionGrant.divisionId)
      )
      .where(eq(mailboxDivisionGrant.mailboxId, input.mailboxId)),
    selectedMailbox.accessMode === "private"
      ? []
      : db
          .select({
            divisionId: organizationDivision.id,
            divisionName: organizationDivision.name,
            role: mailboxDivisionGrant.role,
            userId: member.userId,
          })
          .from(mailboxDivisionGrant)
          .innerJoin(
            organizationDivision,
            eq(organizationDivision.id, mailboxDivisionGrant.divisionId)
          )
          .innerJoin(
            organizationDivisionMember,
            eq(organizationDivisionMember.divisionId, organizationDivision.id)
          )
          .innerJoin(member, eq(member.id, organizationDivisionMember.memberId))
          .where(
            and(
              eq(mailboxDivisionGrant.mailboxId, input.mailboxId),
              eq(member.organizationId, selectedMailbox.organizationId),
              eq(
                organizationDivision.organizationId,
                selectedMailbox.organizationId
              )
            )
          )
          .orderBy(asc(organizationDivision.name)),
    selectedMailbox.ownerUserId === null
      ? []
      : db
          .select({ email: user.email, name: user.name })
          .from(user)
          .where(eq(user.id, selectedMailbox.ownerUserId))
          .limit(1),
    selectedMailbox.divisionId === null
      ? []
      : db
          .select({
            id: organizationDivision.id,
            name: organizationDivision.name,
          })
          .from(organizationDivision)
          .where(eq(organizationDivision.id, selectedMailbox.divisionId))
          .limit(1),
    db
      .select({ domain: mailDomain.domain })
      .from(mailDomain)
      .where(eq(mailDomain.catchAllMailboxId, input.mailboxId))
      .limit(1),
    db
      .select({
        autoLabelEnabled: effectiveMailboxPreference("autoLabelEnabled"),
        defaults: organizationMailboxPreferenceDefaults,
        includeApiSentMessages: effectiveMailboxPreference(
          "includeApiSentMessages"
        ),
        overrides: mailboxPreferenceOverrides,
      })
      .from(mailbox)
      .leftJoin(
        mailboxAutomationSettings,
        eq(mailboxAutomationSettings.mailboxId, mailbox.id)
      )
      .leftJoin(
        organizationMailboxPreferences,
        managedMailboxPreferenceDefaultsJoin
      )
      .where(eq(mailbox.id, input.mailboxId))
      .limit(1),
  ]);

  const [preferences] = preferenceRows;
  if (preferences === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Managed mailbox not found." });
  }
  const accessByUser = new Map<
    string,
    {
      directRole: MailboxGrantRole | null;
      divisionGrants: Omit<(typeof inheritedGrants)[number], "userId">[];
    }
  >();
  for (const grant of directGrants) {
    accessByUser.set(grant.userId, {
      directRole: grant.role,
      divisionGrants: [],
    });
  }
  for (const { userId, ...grant } of inheritedGrants) {
    const access = accessByUser.get(userId) ?? {
      directRole: null,
      divisionGrants: [],
    };
    access.divisionGrants.push(grant);
    accessByUser.set(userId, access);
  }
  return {
    directGrants,
    divisionGrants,
    mailbox: {
      ...selectedMailbox,
      autoLabelEnabled: preferences.autoLabelEnabled,
      catchAllDomain: catchAllDomain[0]?.domain ?? null,
      divisionName: selectedDivision[0]?.name ?? null,
      includeApiSentMessages: preferences.includeApiSentMessages,
      ownerEmail: ownerProfile[0]?.email ?? null,
      ownerName: ownerProfile[0]?.name ?? null,
    },
    mailboxPreferences: {
      defaults: preferences.defaults,
      overrides: preferences.overrides,
    },
    memberAccess: [...accessByUser].map(([userId, access]) => ({
      divisionGrants: access.divisionGrants,
      role: getStrongestMailboxGrantRole([
        access.directRole,
        ...access.divisionGrants.map((grant) => grant.role),
      ]),
      userId,
    })),
  };
};

export const updateManagedMailbox = async (input: {
  displayName?: string | null;
  divisionId?: string | null;
  includeApiSentMessages?: boolean;
  mailboxId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const selectedMailbox = await assertManagedMailboxConfigurator(
      input.mailboxId,
      input.userId,
      tx
    );
    if (input.includeApiSentMessages !== undefined) {
      await getAuthorizedManagedMailbox(
        {
          mailboxId: input.mailboxId,
          requiredRoles: ["manager"],
          userId: input.userId,
        },
        tx
      );
    }
    if (
      selectedMailbox.accessMode === "private" &&
      input.divisionId !== undefined
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Private mailboxes cannot belong to a division.",
      });
    }
    await assertDivisionBelongsToOrganization(
      input.divisionId,
      selectedMailbox.organizationId,
      tx
    );
    await tx
      .update(mailbox)
      .set({
        ...(input.displayName === undefined
          ? {}
          : {
              displayName: input.displayName ? input.displayName.trim() : null,
            }),
        ...(input.divisionId === undefined
          ? {}
          : { divisionId: input.divisionId }),
        ...(input.includeApiSentMessages === undefined
          ? {}
          : {
              includeApiSentMessages: input.includeApiSentMessages,
              includeApiSentMessagesOverride: input.includeApiSentMessages,
            }),
        updatedAt: new Date(),
      })
      .where(eq(mailbox.id, input.mailboxId));

    return { mailboxId: input.mailboxId };
  });

export const setManagedMailboxAccessMode = async (input: {
  accessMode: MailboxAccessMode;
  mailboxId: string;
  ownerUserId?: string | null;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const selectedMailbox = await assertManagedMailboxConfigurator(
      input.mailboxId,
      input.userId,
      tx
    );
    const ownerId =
      input.accessMode === "private"
        ? (input.ownerUserId ?? selectedMailbox.ownerUserId)
        : null;
    if (
      input.accessMode === "shared" &&
      input.ownerUserId !== null &&
      input.ownerUserId !== undefined
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Shared inboxes do not have an individual owner.",
      });
    }
    if (
      input.accessMode === selectedMailbox.accessMode &&
      ownerId === selectedMailbox.ownerUserId
    ) {
      return {
        accessMode: input.accessMode,
        affectedUserIds: [],
        mailboxId: input.mailboxId,
        ownerUserId: ownerId,
      };
    }
    const managerId = ownerId ?? selectedMailbox.ownerUserId;
    let managerMembership: { id: string } | undefined;
    if (input.accessMode === "private") {
      await assertOrganizationManager(
        {
          organizationId: selectedMailbox.organizationId,
          userId: input.userId,
        },
        tx
      );
      const [routedDomain] = await tx
        .select({ id: mailDomain.id })
        .from(mailDomain)
        .where(eq(mailDomain.catchAllMailboxId, input.mailboxId))
        .limit(1);
      if (routedDomain !== undefined) {
        throw new ORPCError("CONFLICT", {
          message:
            "Change or disable the whole-domain route before making this inbox private.",
        });
      }
      if (!ownerId) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Choose a team member who owns this private mailbox.",
        });
      }
    }
    if (managerId !== null) {
      [managerMembership] = await tx
        .select({ id: member.id })
        .from(member)
        .where(
          and(
            eq(member.organizationId, selectedMailbox.organizationId),
            eq(member.userId, managerId)
          )
        )
        .limit(1)
        .for("key share");
      if (managerMembership === undefined && input.accessMode === "private") {
        throw new ORPCError("BAD_REQUEST", {
          message: "The mailbox owner must be a member of this team.",
        });
      }
    }
    const previousRecipients = await listMailUpdateRecipients(
      input.mailboxId,
      tx
    );
    const now = new Date();
    // Clear latent division grants in both directions so changing mode cannot revive access.
    await tx
      .delete(mailboxDivisionGrant)
      .where(eq(mailboxDivisionGrant.mailboxId, input.mailboxId));
    if (input.accessMode === "private") {
      await tx
        .delete(mailboxGrant)
        .where(eq(mailboxGrant.mailboxId, input.mailboxId));
    }
    if (managerId !== null && managerMembership !== undefined) {
      await tx
        .insert(mailboxGrant)
        .values({
          createdAt: now,
          id: randomUUID(),
          mailboxId: input.mailboxId,
          memberId: managerMembership.id,
          role: "manager",
          updatedAt: now,
          userId: managerId,
        })
        .onConflictDoUpdate({
          set: {
            memberId: managerMembership.id,
            role: "manager",
            updatedAt: now,
          },
          target: [mailboxGrant.mailboxId, mailboxGrant.userId],
        });
    }
    await tx
      .update(mailbox)
      .set({
        accessMode: input.accessMode,
        divisionId: null,
        managedOwnerUserId: ownerId,
        updatedAt: now,
      })
      .where(eq(mailbox.id, input.mailboxId));
    return {
      accessMode: input.accessMode,
      affectedUserIds: [
        ...previousRecipients,
        ...(managerId === null ? [] : [managerId]),
      ],
      mailboxId: input.mailboxId,
      ownerUserId: ownerId,
    };
  });

const assertCanReduceDirectManager = async (
  input: { mailboxId: string; memberId: string; organizationId: string },
  tx: Pick<typeof db, "select">
) => {
  const [targetGrant] = await tx
    .select({ role: mailboxGrant.role })
    .from(mailboxGrant)
    .where(
      and(
        eq(mailboxGrant.mailboxId, input.mailboxId),
        eq(mailboxGrant.memberId, input.memberId)
      )
    )
    .limit(1);
  if (targetGrant?.role !== "manager") {
    return;
  }
  const [remainingManager] = await tx
    .select({ userId: member.userId })
    .from(member)
    .where(
      and(
        eq(member.organizationId, input.organizationId),
        sql`(
      exists (
        select 1 from ${mailboxGrant}
        where ${mailboxGrant.mailboxId} = ${input.mailboxId}
          and ${mailboxGrant.role} = 'manager'
          and ${mailboxGrant.memberId} = ${member.id}
          and ${mailboxGrant.userId} = ${member.userId}
          and ${mailboxGrant.memberId} <> ${input.memberId}
      ) or exists (
        select 1 from ${mailboxDivisionGrant}
        join ${organizationDivision} on ${organizationDivision.id} = ${mailboxDivisionGrant.divisionId}
          and ${organizationDivision.organizationId} = ${input.organizationId}
        join ${organizationDivisionMember} on ${organizationDivisionMember.divisionId} = ${organizationDivision.id}
        where ${mailboxDivisionGrant.mailboxId} = ${input.mailboxId}
          and ${mailboxDivisionGrant.role} = 'manager'
          and ${organizationDivisionMember.memberId} = ${member.id}
      )
    )`
      )
    )
    .limit(1);
  if (remainingManager === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Assign another inbox manager before changing the last manager’s access.",
    });
  }
};

export const setManagedMailboxGrant = async (input: {
  mailboxId: string;
  role: MailboxGrantRole;
  targetUserId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const selectedMailbox = await assertManagedMailboxConfigurator(
      input.mailboxId,
      input.userId,
      tx
    );
    if (selectedMailbox.accessMode === "private") {
      await getAuthorizedManagedMailbox(
        {
          mailboxId: input.mailboxId,
          requiredRoles: ["manager"],
          userId: input.userId,
        },
        tx
      );
    }
    if (
      selectedMailbox.accessMode === "private" &&
      selectedMailbox.ownerUserId === input.targetUserId
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "The mailbox owner always keeps manager access to a private mailbox.",
      });
    }
    const [target] = await tx
      .select({ memberId: member.id })
      .from(mailbox)
      .innerJoin(
        member,
        and(
          eq(member.organizationId, mailbox.organizationId),
          eq(member.userId, input.targetUserId)
        )
      )
      .where(eq(mailbox.id, input.mailboxId))
      .limit(1)
      .for("key share", { of: member });
    if (target === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Mailbox grants can only be assigned to team members.",
      });
    }

    if (selectedMailbox.accessMode === "shared" && input.role !== "manager") {
      await assertCanReduceDirectManager(
        {
          mailboxId: input.mailboxId,
          memberId: target.memberId,
          organizationId: selectedMailbox.organizationId,
        },
        tx
      );
    }

    const now = new Date();
    await tx
      .insert(mailboxGrant)
      .values({
        createdAt: now,
        id: randomUUID(),
        mailboxId: input.mailboxId,
        memberId: target.memberId,
        role: input.role,
        updatedAt: now,
        userId: input.targetUserId,
      })
      .onConflictDoUpdate({
        set: { memberId: target.memberId, role: input.role, updatedAt: now },
        target: [mailboxGrant.mailboxId, mailboxGrant.userId],
      });
    return {
      mailboxId: input.mailboxId,
      role: input.role,
      userId: input.targetUserId,
    };
  });

export const removeManagedMailboxGrant = async (input: {
  mailboxId: string;
  targetUserId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const selectedMailbox = await assertManagedMailboxConfigurator(
      input.mailboxId,
      input.userId,
      tx
    );
    if (selectedMailbox.accessMode === "private") {
      await getAuthorizedManagedMailbox(
        {
          mailboxId: input.mailboxId,
          requiredRoles: ["manager"],
          userId: input.userId,
        },
        tx
      );
    }
    if (
      selectedMailbox.accessMode === "private" &&
      selectedMailbox.ownerUserId === input.targetUserId
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "The mailbox owner cannot lose access. Transfer ownership or make the mailbox shared first.",
      });
    }
    const [targetMembership] = await tx
      .select({ id: member.id })
      .from(member)
      .where(
        and(
          eq(member.organizationId, selectedMailbox.organizationId),
          eq(member.userId, input.targetUserId)
        )
      )
      .limit(1)
      .for("key share");
    if (targetMembership === undefined) {
      return { removed: true };
    }
    if (selectedMailbox.accessMode === "shared") {
      await assertCanReduceDirectManager(
        {
          mailboxId: input.mailboxId,
          memberId: targetMembership.id,
          organizationId: selectedMailbox.organizationId,
        },
        tx
      );
    }

    await tx
      .delete(mailboxGrant)
      .where(
        and(
          eq(mailboxGrant.mailboxId, input.mailboxId),
          eq(mailboxGrant.memberId, targetMembership.id),
          eq(mailboxGrant.userId, input.targetUserId)
        )
      );
    return { removed: true };
  });

export const setManagedMailboxDivisionGrant = async (input: {
  divisionId: string;
  mailboxId: string;
  role: MailboxGrantRole;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const selectedMailbox = await assertManagedMailboxConfigurator(
      input.mailboxId,
      input.userId,
      tx
    );
    if (selectedMailbox.accessMode === "private") {
      throw new ORPCError("BAD_REQUEST", {
        message: "Division access isn't available for private mailboxes.",
      });
    }
    await assertDivisionBelongsToOrganization(
      input.divisionId,
      selectedMailbox.organizationId,
      tx
    );
    const now = new Date();
    await tx
      .insert(mailboxDivisionGrant)
      .values({
        createdAt: now,
        divisionId: input.divisionId,
        id: randomUUID(),
        mailboxId: input.mailboxId,
        role: input.role,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        set: { role: input.role, updatedAt: now },
        target: [
          mailboxDivisionGrant.mailboxId,
          mailboxDivisionGrant.divisionId,
        ],
      });
    return {
      affectedUserIds: await listMailUpdateRecipients(input.mailboxId, tx),
      divisionId: input.divisionId,
      mailboxId: input.mailboxId,
      role: input.role,
    };
  });

export const removeManagedMailboxDivisionGrant = async (input: {
  divisionId: string;
  mailboxId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, input.mailboxId))
      .for("update");
    const selectedMailbox = await assertManagedMailboxConfigurator(
      input.mailboxId,
      input.userId,
      tx
    );
    if (selectedMailbox.accessMode === "private") {
      throw new ORPCError("BAD_REQUEST", {
        message: "Division access isn't available for private mailboxes.",
      });
    }
    const affectedUserIds = await listMailUpdateRecipients(input.mailboxId, tx);
    await tx
      .delete(mailboxDivisionGrant)
      .where(
        and(
          eq(mailboxDivisionGrant.mailboxId, input.mailboxId),
          eq(mailboxDivisionGrant.divisionId, input.divisionId)
        )
      );
    return { affectedUserIds, removed: true };
  });
