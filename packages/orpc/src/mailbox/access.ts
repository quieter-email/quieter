import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { MailboxGrantRole } from "@quieter/database/schema";
import {
  mailbox,
  mailboxChangeHead,
  mailboxDivisionGrant,
  mailboxGrant,
  member,
  organizationDivision,
  organizationDivisionMember,
} from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";

import { assertTeamActive, isTeamActive } from "../gmail-live/team";

export const MAILBOX_PROVIDER_GMAIL = "gmail" as const;
export const MAILBOX_PROVIDER_MANAGED = "managed" as const;

const mailboxRoleRank: Record<MailboxGrantRole, number> = {
  manager: 3,
  reader: 1,
  responder: 2,
};

export const getStrongestMailboxGrantRole = (
  roles: (MailboxGrantRole | null | undefined)[]
): MailboxGrantRole | null => {
  let strongestRole: MailboxGrantRole | null = null;
  for (const role of roles) {
    if (role === undefined || role === null) {
      continue;
    }
    if (
      strongestRole === undefined ||
      strongestRole === null ||
      mailboxRoleRank[role] > mailboxRoleRank[strongestRole]
    ) {
      strongestRole = role;
    }
  }
  return strongestRole;
};

const roleSatisfies = (
  role: MailboxGrantRole,
  requiredRoles?: MailboxGrantRole[]
) =>
  requiredRoles === undefined ||
  requiredRoles.length === 0 ||
  requiredRoles.some(
    (requiredRole) => mailboxRoleRank[role] >= mailboxRoleRank[requiredRole]
  );

export const resolveManagedMailboxAccess = (input: {
  divisionRoles: MailboxGrantRole[];
  directRoles: MailboxGrantRole[];
  hasCandidateRow: boolean;
  isOwner: boolean;
  requiredRoles?: MailboxGrantRole[];
}): MailboxGrantRole | null => {
  if (!input.hasCandidateRow && !input.isOwner) {
    return null;
  }
  const effectiveRole = getStrongestMailboxGrantRole([
    ...input.directRoles,
    ...input.divisionRoles,
    ...(input.isOwner ? (["manager"] as const) : []),
  ]);
  if (
    effectiveRole === null ||
    !roleSatisfies(effectiveRole, input.requiredRoles)
  ) {
    return null;
  }
  return effectiveRole;
};

const findOwnedGmailMailbox = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  const [gmailMailbox] = await db
    .select({
      emailAddress: mailbox.emailAddress,
      id: mailbox.id,
      organizationId: mailbox.organizationId,
    })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.id, input.mailboxId),
        eq(mailbox.ownerUserId, input.userId),
        eq(mailbox.provider, MAILBOX_PROVIDER_GMAIL)
      )
    )
    .limit(1);
  if (gmailMailbox !== undefined) {
    await assertTeamActive(gmailMailbox.organizationId);
  }
  return gmailMailbox;
};

export const assertOwnedGmailMailbox = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  const gmailMailbox = await findOwnedGmailMailbox(input);
  if (gmailMailbox === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Gmail mailbox not found." });
  }
  return gmailMailbox;
};

export const getAuthorizedManagedMailbox = async (
  input: {
    includeChangeVersion?: boolean;
    mailboxId: string;
    requiredRoles?: MailboxGrantRole[];
    userId: string;
  },
  database: Pick<typeof db, "select"> = db
) => {
  const mailChangeVersion =
    input.includeChangeVersion === true
      ? sql`(select ${mailboxChangeHead.version} from ${mailboxChangeHead} where ${mailboxChangeHead.mailboxId} = ${mailbox.id})`.mapWith(
          mailboxChangeHead.version
        )
      : sql<null>`null`;
  const [direct] = await database
    .select({
      contentRevision: mailbox.contentRevision,
      displayName: mailbox.displayName,
      emailAddress: mailbox.emailAddress,
      everyoneRole: mailbox.everyoneRole,
      id: mailbox.id,
      mailChangeVersion,
      organizationId: mailbox.organizationId,
      ownerUserId: mailbox.managedOwnerUserId,
      provider: mailbox.provider,
      role: mailboxGrant.role,
    })
    .from(mailbox)
    .innerJoin(
      member,
      and(
        eq(member.userId, input.userId),
        eq(member.organizationId, mailbox.organizationId)
      )
    )
    .leftJoin(
      mailboxGrant,
      and(
        eq(mailboxGrant.mailboxId, mailbox.id),
        eq(mailboxGrant.memberId, member.id),
        eq(mailboxGrant.userId, member.userId)
      )
    )
    .where(
      and(
        eq(mailbox.id, input.mailboxId),
        eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
      )
    )
    .limit(1);
  if (direct === undefined || direct.organizationId === null) {
    throw new ORPCError("NOT_FOUND", { message: "Managed mailbox not found." });
  }

  const divisionRows = await database
    .select({ role: mailboxDivisionGrant.role })
    .from(mailboxDivisionGrant)
    .innerJoin(mailbox, eq(mailbox.id, mailboxDivisionGrant.mailboxId))
    .innerJoin(
      organizationDivision,
      eq(organizationDivision.id, mailboxDivisionGrant.divisionId)
    )
    .innerJoin(
      organizationDivisionMember,
      eq(organizationDivisionMember.divisionId, organizationDivision.id)
    )
    .innerJoin(
      member,
      and(
        eq(member.id, organizationDivisionMember.memberId),
        eq(member.userId, input.userId),
        eq(member.organizationId, mailbox.organizationId)
      )
    )
    .where(
      and(
        eq(mailbox.id, input.mailboxId),
        eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED),
        isNull(mailbox.managedOwnerUserId),
        eq(organizationDivision.organizationId, mailbox.organizationId)
      )
    );

  const { everyoneRole, ...selectedMailbox } = direct;
  const effectiveRole = resolveManagedMailboxAccess({
    directRoles: [
      direct.role,
      direct.ownerUserId === null ? everyoneRole : null,
    ].filter((role) => role !== null),
    divisionRoles: divisionRows.map((row) => row.role),
    hasCandidateRow: true,
    isOwner: direct.ownerUserId === input.userId,
    requiredRoles: input.requiredRoles,
  });
  if (effectiveRole === null) {
    throw new ORPCError("NOT_FOUND", { message: "Managed mailbox not found." });
  }

  await assertTeamActive(direct.organizationId, database);
  return {
    ...selectedMailbox,
    organizationId: direct.organizationId,
    role: effectiveRole,
  };
};

export const getRuleMailbox = async (
  input: Parameters<typeof getAuthorizedManagedMailbox>[0]
) => {
  const gmail = await findOwnedGmailMailbox(input);
  if (gmail !== undefined) {
    return { ...gmail, provider: "gmail" as const };
  }
  return await getAuthorizedManagedMailbox(input);
};

export const filterActiveTeamMailboxes = async <
  T extends { organizationId: string | null },
>(
  rows: T[],
  database: Pick<typeof db, "select"> = db
) => {
  const teams = new Set(rows.map(({ organizationId }) => organizationId));
  const active = new Map(
    await Promise.all(
      Array.from(teams, async (id) => {
        const allowed = await isTeamActive(id, database).catch(
          (error: unknown) => {
            if (!(error instanceof ORPCError && error.code === "FORBIDDEN")) {
              reportError(error, { operation: "mailbox:team-access" });
            }
            return false;
          }
        );
        return [id, allowed] as const;
      })
    )
  );
  return rows.filter(
    ({ organizationId }) => active.get(organizationId) === true
  );
};

/** The set form of getAuthorizedManagedMailbox, for reads that need no role. */
export const listAuthorizedManagedMailboxIds = async (input: {
  mailboxIds: readonly string[];
  userId: string;
}): Promise<string[]> => {
  if (input.mailboxIds.length === 0) {
    return [];
  }
  const divisionGrant = db
    .select({ role: mailboxDivisionGrant.role })
    .from(mailboxDivisionGrant)
    .innerJoin(
      organizationDivision,
      eq(organizationDivision.id, mailboxDivisionGrant.divisionId)
    )
    .innerJoin(
      organizationDivisionMember,
      and(
        eq(organizationDivisionMember.divisionId, organizationDivision.id),
        eq(organizationDivisionMember.memberId, member.id)
      )
    )
    .where(
      and(
        eq(mailboxDivisionGrant.mailboxId, mailbox.id),
        eq(organizationDivision.organizationId, mailbox.organizationId)
      )
    );
  const rows = await db
    .select({ id: mailbox.id, organizationId: mailbox.organizationId })
    .from(mailbox)
    .innerJoin(
      member,
      and(
        eq(member.userId, input.userId),
        eq(member.organizationId, mailbox.organizationId)
      )
    )
    .leftJoin(
      mailboxGrant,
      and(
        eq(mailboxGrant.mailboxId, mailbox.id),
        eq(mailboxGrant.memberId, member.id),
        eq(mailboxGrant.userId, member.userId)
      )
    )
    .where(
      and(
        inArray(mailbox.id, [...input.mailboxIds]),
        eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED),
        or(
          eq(mailbox.managedOwnerUserId, input.userId),
          isNotNull(mailboxGrant.role),
          and(
            isNull(mailbox.managedOwnerUserId),
            or(isNotNull(mailbox.everyoneRole), exists(divisionGrant))
          )
        )
      )
    );
  const active = await filterActiveTeamMailboxes(rows);
  return active.map(({ id }) => id);
};
