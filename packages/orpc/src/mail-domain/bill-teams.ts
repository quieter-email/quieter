import {
  sendInboundMailNotice,
  UndeliverableAuthMailError,
} from "@quieter/auth/email";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { activeMailDomainReceiptRoute } from "@quieter/database/mail-domain-state";
import { activeAgentInbox } from "@quieter/database/mailbox-ownership";
import {
  agentInbox,
  inboundMailPause,
  mailDomain,
  member,
  organization,
  user,
} from "@quieter/database/schema";
import type { InboundMailPauseReason } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";

import { requestMailDomainCleanup } from "./cleanup-queue";

const TEAM_PREFIX = "team:";

/** The team when nobody pays for it. Any other subject is a payer. */
export const getUnfundedTeamId = (subjectId: string) =>
  subjectId.startsWith(TEAM_PREFIX)
    ? subjectId.slice(TEAM_PREFIX.length)
    : null;

/** Settlement and plan changes take the same lock, so amounts and plan stand still. */
export const lockBill = async (
  transaction: DatabaseTransaction,
  subjectId: string
) => {
  const teamId = getUnfundedTeamId(subjectId);
  await (teamId === null
    ? transaction
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, subjectId))
        .for("no key update")
    : transaction
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.id, teamId))
        .for("no key update"));
};

/** Teams that receive mail, and teams that were told about a stop before. */
export const listReceivingTeams = async (
  subjectId: string,
  reason: InboundMailPauseReason,
  client: Pick<typeof db, "select">
) => {
  const teamId = getUnfundedTeamId(subjectId);
  const teams = await client
    .select({
      billingOwnerChangedAt: organization.billingOwnerChangedAt,
      finalNoticeSentAt: inboundMailPause.finalNoticeSentAt,
      id: organization.id,
      name: organization.name,
      noticeOnly: inboundMailPause.noticeOnly,
      noticeSentAt: inboundMailPause.noticeSentAt,
      pausedAt: inboundMailPause.pausedAt,
    })
    .from(organization)
    .leftJoin(
      inboundMailPause,
      and(
        eq(inboundMailPause.organizationId, organization.id),
        eq(inboundMailPause.reason, reason)
      )
    )
    .where(
      and(
        teamId === null
          ? eq(organization.billingOwnerUserId, subjectId)
          : and(
              eq(organization.id, teamId),
              isNull(organization.billingOwnerUserId)
            ),
        isNull(organization.billingDeletionRequestedAt),
        or(
          isNotNull(inboundMailPause.reason),
          exists(
            client
              .select({ id: mailDomain.id })
              .from(mailDomain)
              .where(
                and(
                  eq(mailDomain.organizationId, organization.id),
                  activeMailDomainReceiptRoute
                )
              )
          ),
          exists(
            client
              .select({ id: agentInbox.id })
              .from(agentInbox)
              .where(
                and(
                  eq(agentInbox.organizationId, organization.id),
                  activeAgentInbox,
                  isNotNull(agentInbox.mailboxId)
                )
              )
          )
        )
      )
    )
    .orderBy(asc(organization.name), asc(organization.id));
  return teams.map(({ billingOwnerChangedAt, ...team }) => ({
    ...team,
    /** A new payer has not seen the notice that the previous one got. */
    isForPreviousPayer:
      billingOwnerChangedAt !== null &&
      team.noticeSentAt !== null &&
      team.noticeSentAt < billingOwnerChangedAt,
  }));
};

export type ReceivingTeam = Awaited<
  ReturnType<typeof listReceivingTeams>
>[number];

/** Asks for the routes of these teams to follow the stored state. */
export const rerouteTeams = async (
  teamIds: string[],
  transaction: DatabaseTransaction
) => {
  if (teamIds.length === 0) {
    return;
  }
  const domains = await transaction
    .select({ domain: mailDomain.domain })
    .from(mailDomain)
    .where(
      and(
        inArray(mailDomain.organizationId, teamIds),
        activeMailDomainReceiptRoute
      )
    )
    .orderBy(asc(mailDomain.domain));
  await requestMailDomainCleanup(
    domains.map(({ domain }) => domain),
    transaction
  );
};

/**
 * Tells the payer, or the owners when nobody pays. Throws when it should be
 * tried again. An address that can never receive mail must not keep a limit
 * from working.
 */
export const notifyBill = async (
  subjectId: string,
  notice: Omit<Parameters<typeof sendInboundMailNotice>[0], "email">
) => {
  const teamId = getUnfundedTeamId(subjectId);
  const recipients =
    teamId === null
      ? await db
          .select({ email: user.email })
          .from(user)
          .where(eq(user.id, subjectId))
      : await db
          .selectDistinct({ email: user.email })
          .from(member)
          .innerJoin(user, eq(user.id, member.userId))
          .where(
            and(
              eq(member.organizationId, teamId),
              sql`'owner' = any(string_to_array(${member.role}, ','))`
            )
          );
  const failures: unknown[] = [];
  for (const { email } of recipients) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- A team has very few owners.
      await sendInboundMailNotice({ ...notice, email });
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length < recipients.length) {
    return;
  }
  const temporary = failures.find(
    (error) => !(error instanceof UndeliverableAuthMailError)
  );
  if (temporary !== undefined) {
    throw new Error("Could not send a notice about incoming mail.", {
      cause: temporary,
    });
  }
  reportError(new Error("No one could receive a notice about incoming mail."), {
    operation: "mail-domain:incoming-mail-notice",
  });
};
