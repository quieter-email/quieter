import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { inboundMailDomainReady } from "@quieter/database/mail-domain-state";
import type { MailboxGrantRole } from "@quieter/database/schema";
import {
  mailbox,
  mailboxAutomationSettings,
  mailboxDivisionGrant,
  mailboxGrant,
  mailboxOwnership,
  mailDomain,
  member,
  organizationDivision,
  organizationDivisionMember,
  organizationMailboxPreferences,
  user,
} from "@quieter/database/schema";
import { and, asc, eq, or, sql } from "drizzle-orm";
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
      everyoneRole: mailbox.everyoneRole,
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

const mailboxGrantRoleSchema = z.enum(["reader", "responder", "manager"]);
const targetIdSchema = z.string().trim().min(1);

export const managedMailboxAccessGrantSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("person"),
    role: mailboxGrantRoleSchema.nullable(),
    userId: targetIdSchema,
  }),
  z.object({
    divisionId: targetIdSchema,
    kind: z.literal("division"),
    role: mailboxGrantRoleSchema.nullable(),
  }),
  z.object({
    kind: z.literal("everyone"),
    role: z.enum(["reader", "responder"]).nullable(),
  }),
]);

type ManagedMailboxAccessGrant = z.infer<
  typeof managedMailboxAccessGrantSchema
>;

const writeMailboxAccessGrant = async (
  tx: DatabaseTransaction,
  scope: { mailboxId: string; organizationId: string },
  grant: ManagedMailboxAccessGrant
) => {
  const { mailboxId, organizationId } = scope;
  const now = new Date();
  switch (grant.kind) {
    case "person": {
      const [target] = await tx
        .select({ id: member.id })
        .from(member)
        .where(
          and(
            eq(member.organizationId, organizationId),
            eq(member.userId, grant.userId)
          )
        )
        .for("key share");
      if (target === undefined) {
        if (grant.role === null) {
          return;
        }
        throw new ORPCError("BAD_REQUEST", {
          message: "Choose someone who belongs to this team.",
        });
      }
      if (grant.role === null) {
        await tx
          .delete(mailboxGrant)
          .where(
            and(
              eq(mailboxGrant.mailboxId, mailboxId),
              eq(mailboxGrant.memberId, target.id),
              eq(mailboxGrant.userId, grant.userId)
            )
          );
        return;
      }
      await tx
        .insert(mailboxGrant)
        .values({
          createdAt: now,
          id: randomUUID(),
          mailboxId,
          memberId: target.id,
          role: grant.role,
          updatedAt: now,
          userId: grant.userId,
        })
        .onConflictDoUpdate({
          set: { memberId: target.id, role: grant.role, updatedAt: now },
          target: [mailboxGrant.mailboxId, mailboxGrant.userId],
        });
      return;
    }
    case "division": {
      if (grant.role === null) {
        await tx
          .delete(mailboxDivisionGrant)
          .where(
            and(
              eq(mailboxDivisionGrant.mailboxId, mailboxId),
              eq(mailboxDivisionGrant.divisionId, grant.divisionId)
            )
          );
        return;
      }
      await assertDivisionBelongsToOrganization(
        grant.divisionId,
        organizationId,
        tx
      );
      await tx
        .insert(mailboxDivisionGrant)
        .values({
          createdAt: now,
          divisionId: grant.divisionId,
          id: randomUUID(),
          mailboxId,
          role: grant.role,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          set: { role: grant.role, updatedAt: now },
          target: [
            mailboxDivisionGrant.mailboxId,
            mailboxDivisionGrant.divisionId,
          ],
        });
      return;
    }
    case "everyone": {
      await tx
        .update(mailbox)
        .set({ everyoneRole: grant.role, updatedAt: now })
        .where(eq(mailbox.id, mailboxId));
      return;
    }
    default: {
      const exhaustive: never = grant;
      throw new ORPCError("BAD_REQUEST", { cause: exhaustive });
    }
  }
};

export const createManagedMailboxInputSchema =
  managedMailboxAddressSchema.safeExtend({
    accessMode: z.enum(["private", "shared"]).optional(),
    displayName: z.string().trim().max(120).nullable().optional(),
    divisionId: targetIdSchema.nullable().optional(),
    grants: z.array(managedMailboxAccessGrantSchema).optional(),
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
  const grants = input.grants ?? [];
  if (
    input.grants !== undefined &&
    (input.accessMode !== undefined ||
      (input.ownerUserId !== null && input.ownerUserId !== undefined) ||
      (input.divisionId !== null && input.divisionId !== undefined))
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose mailbox access in one place.",
    });
  }
  if (
    grants.some(
      (grant) => grant.kind === "person" && grant.userId === input.userId
    )
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "The mailbox creator already has owner access.",
    });
  }
  const accessMode =
    input.accessMode ??
    (input.grants !== undefined &&
    input.receiveWholeDomain !== true &&
    !grants.some((grant) => grant.role !== null)
      ? "private"
      : "shared");
  const ownerId =
    accessMode === "private"
      ? (input.ownerUserId ??
        (input.grants === undefined ? null : input.userId))
      : null;
  if (accessMode === "private") {
    if (input.receiveWholeDomain === true) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose a mailbox set up to receive the whole domain.",
      });
    }
    if (ownerId === null) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose a team member as the mailbox owner.",
      });
    }
    if (input.divisionId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Use Access to give a division mailbox access.",
      });
    }
  }
  if (
    accessMode === "shared" &&
    input.ownerUserId !== null &&
    input.ownerUserId !== undefined
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Use Access to give a team member owner access.",
    });
  }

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
  const affectedUserIds = await db.transaction(async (tx) => {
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
        message: "Only team owners and admins can create mailboxes.",
      });
    }

    let managerMemberId = creatorMembership.id;
    if (ownerId !== null && ownerId !== input.userId) {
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
    await tx.insert(mailboxGrant).values({
      createdAt: now,
      id: randomUUID(),
      mailboxId,
      memberId: managerMemberId,
      role: "manager",
      updatedAt: now,
      userId: ownerId ?? input.userId,
    });
    await tx
      .insert(mailboxOwnership)
      .values({ mailboxId, memberId: managerMemberId });
    for (const grant of grants) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Keep each grant in the mailbox creation transaction.
      await writeMailboxAccessGrant(
        tx,
        { mailboxId, organizationId: input.organizationId },
        grant
      );
    }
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
    return await listMailUpdateRecipients(mailboxId, tx);
  });
  return { affectedUserIds, mailboxId };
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
        or(
          eq(mailbox.accessMode, "shared"),
          eq(mailbox.managedOwnerUserId, input.userId)
        ),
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
    authorized,
    directGrants,
    divisionGrants,
    inheritedGrants,
    ownerProfile,
    selectedDivision,
    catchAllDomain,
    preferenceRows,
  ] = await Promise.all([
    getAuthorizedManagedMailbox(input).catch((error: unknown) => {
      if (error instanceof ORPCError && error.code === "NOT_FOUND") {
        return null;
      }
      throw error;
    }),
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
    canManageAccess: authorized?.role === "manager",
    directGrants,
    divisionGrants,
    mailbox: {
      ...selectedMailbox,
      autoLabelEnabled: preferences.autoLabelEnabled,
      catchAllDomain: catchAllDomain[0]?.domain ?? null,
      divisionName: selectedDivision[0]?.name ?? null,
      everyoneRole:
        selectedMailbox.accessMode === "shared"
          ? selectedMailbox.everyoneRole
          : null,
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
        selectedMailbox.everyoneRole,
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
        message: "Use Access to give a division mailbox access.",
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

export const allowMailboxCollaboration = async (
  tx: DatabaseTransaction,
  scope: { mailboxId: string; organizationId: string },
  ownerUserId: string
) => {
  await writeMailboxAccessGrant(tx, scope, {
    kind: "person",
    role: "manager",
    userId: ownerUserId,
  });
  // Grants ignored by the former owner-only policy must never become active.
  await tx
    .delete(mailboxDivisionGrant)
    .where(eq(mailboxDivisionGrant.mailboxId, scope.mailboxId));
  await tx
    .update(mailbox)
    .set({
      accessMode: "shared",
      everyoneRole: null,
      managedOwnerUserId: null,
      updatedAt: new Date(),
    })
    .where(eq(mailbox.id, scope.mailboxId));
};

export const changeManagedMailboxAccess = async (input: {
  grant: ManagedMailboxAccessGrant;
  mailboxId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    const { grant, mailboxId, userId } = input;
    await tx.execute(
      sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
    );
    await tx
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, mailboxId))
      .for("update");
    const selectedMailbox = await getAuthorizedManagedMailbox(
      { mailboxId, requiredRoles: ["manager"], userId },
      tx
    );
    const scope = { mailboxId, organizationId: selectedMailbox.organizationId };
    const previousRecipients = await listMailUpdateRecipients(mailboxId, tx);
    if (selectedMailbox.ownerUserId !== null) {
      if (
        grant.kind === "person" &&
        selectedMailbox.ownerUserId === grant.userId
      ) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Add another owner before changing this owner's access.",
        });
      }
      if (grant.role !== null) {
        await allowMailboxCollaboration(tx, scope, selectedMailbox.ownerUserId);
      }
    }
    await writeMailboxAccessGrant(tx, scope, grant);

    const [owner] = await tx
      .select({ id: member.id })
      .from(mailbox)
      .innerJoin(member, eq(member.organizationId, mailbox.organizationId))
      .leftJoin(
        mailboxGrant,
        and(
          eq(mailboxGrant.mailboxId, mailbox.id),
          eq(mailboxGrant.memberId, member.id),
          eq(mailboxGrant.userId, member.userId)
        )
      )
      .leftJoin(mailboxOwnership, eq(mailboxOwnership.mailboxId, mailbox.id))
      .where(
        and(
          eq(mailbox.id, mailboxId),
          or(
            eq(member.userId, mailbox.managedOwnerUserId),
            eq(mailboxGrant.role, "manager")
          )
        )
      )
      .orderBy(
        sql`case when ${mailboxOwnership.memberId} = ${member.id} then 0 else 1 end`,
        asc(mailboxGrant.createdAt),
        asc(member.id)
      )
      .limit(1)
      .for("key share", { of: member });
    if (owner === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Give someone owner access before removing the last owner.",
      });
    }
    await tx
      .insert(mailboxOwnership)
      .values({ mailboxId, memberId: owner.id })
      .onConflictDoUpdate({
        set: { memberId: owner.id },
        target: mailboxOwnership.mailboxId,
      });

    return {
      affectedUserIds: [
        ...new Set([
          ...previousRecipients,
          ...(await listMailUpdateRecipients(mailboxId, tx)),
        ]),
      ],
      mailboxId,
    };
  });
