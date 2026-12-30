import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import {
  gmailCredential,
  gmailLive,
  gmailLivePermit,
  mailbox,
  member,
  organization,
  platformAdmin,
  teamEnvironment,
  user,
} from "@quieter/database/schema";
import { and, eq, inArray, lt, max, sql } from "drizzle-orm";

import {
  lockGmailLiveSubject,
  PERMIT_MS,
  productionAccount,
  settleHolder,
} from "./authority";
import type { HostedEnvironment } from "./authority";

export type TeamRequest = {
  organizationId: string;
  actorEmail: string | null;
  subjects: string[];
  to?: HostedEnvironment;
};

export type TeamStatus = {
  holder: HostedEnvironment;
  finishingBy: string | null;
  canMove: boolean;
  epochs: { subject: string; epoch: number }[];
};

const resolveProductionTeam = async (
  tx: DatabaseExecutor,
  input: TeamRequest
) => {
  const [linked] = await tx
    .select({ id: teamEnvironment.organizationId })
    .from(teamEnvironment)
    .where(eq(teamEnvironment.stagingOrganizationId, input.organizationId));
  const matches = await tx
    .selectDistinct({ id: mailbox.organizationId })
    .from(gmailCredential)
    .innerJoin(mailbox, eq(mailbox.id, gmailCredential.mailboxId))
    .where(inArray(gmailCredential.googleSubject, input.subjects));
  if (
    matches.length > 1 ||
    (linked !== undefined && matches.some((row) => row.id !== linked.id))
  ) {
    throw new ORPCError("FORBIDDEN");
  }
  return linked?.id ?? matches[0]?.id ?? null;
};

const loadTeam = async (
  tx: DatabaseExecutor,
  organizationId: string,
  actorEmail: string | null
) => {
  const [stored] = await tx
    .select()
    .from(teamEnvironment)
    .where(eq(teamEnvironment.organizationId, organizationId));
  const owners = await tx
    .select({ email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .innerJoin(platformAdmin, eq(platformAdmin.userId, member.userId))
    .where(
      and(
        eq(member.organizationId, organizationId),
        eq(user.emailVerified, true),
        sql`'owner' = any(string_to_array(${member.role}, ','))`
      )
    );
  if (stored === undefined && owners.length === 0) {
    return { accounts: [], eligible: false, operator: false, stored };
  }
  const accounts = await tx
    .select({
      epoch: gmailLive.epoch,
      grantedAt: platformAdmin.grantedAt,
      subject: gmailCredential.googleSubject,
    })
    .from(mailbox)
    .innerJoin(gmailCredential, eq(mailbox.id, gmailCredential.mailboxId))
    .leftJoin(platformAdmin, eq(platformAdmin.userId, mailbox.ownerUserId))
    .leftJoin(
      gmailLive,
      eq(gmailLive.googleSubject, gmailCredential.googleSubject)
    )
    .where(eq(mailbox.organizationId, organizationId))
    .orderBy(gmailCredential.googleSubject);
  const eligible =
    owners.length > 0 &&
    accounts.length > 0 &&
    accounts.every((row) => row.grantedAt !== null);
  const operator = owners.some((row) => row.email.toLowerCase() === actorEmail);
  return { accounts, eligible, operator, stored };
};

export const productionTeamEnvironment = async (
  caller: HostedEnvironment,
  input: TeamRequest,
  onProductionWake?: (mailboxId: string) => void | Promise<void>
): Promise<TeamStatus | null> => {
  const wakes: string[] = [];
  const status = await db.transaction(async (tx) => {
    const organizationId =
      caller === "production"
        ? input.organizationId
        : await resolveProductionTeam(tx, input);
    if (!organizationId) {
      if (input.to) {
        throw new ORPCError("FORBIDDEN");
      }
      return null;
    }
    const initial = input.to
      ? null
      : await loadTeam(tx, organizationId, input.actorEmail);
    const needsWrite =
      initial === null ||
      (initial.stored?.holder === "staging" && !initial.eligible) ||
      (caller === "staging" &&
        initial.operator &&
        initial.eligible &&
        !initial.stored?.stagingOrganizationId);
    if (needsWrite) {
      // The team before its mailbox access, like everything that counts limits.
      await tx
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.id, organizationId))
        .for("no key update");
      await lockOrganizationMailboxAccess(tx, organizationId);
      if (
        caller === "staging" &&
        (await resolveProductionTeam(tx, input)) !== organizationId
      ) {
        throw new ORPCError("FORBIDDEN");
      }
    }
    const { accounts, eligible, operator, stored } = needsWrite
      ? await loadTeam(tx, organizationId, input.actorEmail)
      : initial;
    if (
      caller === "staging" &&
      stored?.stagingOrganizationId &&
      stored.stagingOrganizationId !== input.organizationId
    ) {
      throw new ORPCError("FORBIDDEN");
    }
    const canMove = operator && eligible;
    if (
      input.to &&
      !canMove &&
      !(operator && input.to === "production" && stored?.holder === "staging")
    ) {
      throw new ORPCError("FORBIDDEN");
    }
    if (stored === undefined && !eligible && caller === "production") {
      return null;
    }
    const reclaim = !eligible && stored?.holder === "staging";
    const target = reclaim ? "production" : input.to;
    const holder = target ?? stored?.holder ?? "production";
    const bind =
      caller === "staging" && canMove && !stored?.stagingOrganizationId;
    if (target || bind) {
      const stagingOrganizationId = bind ? input.organizationId : undefined;
      await tx
        .insert(teamEnvironment)
        .values({ holder, organizationId, stagingOrganizationId })
        .onConflictDoUpdate({
          set: {
            holder: target,
            stagingOrganizationId,
          },
          target: teamEnvironment.organizationId,
        });
    }
    if (target) {
      for (const row of accounts) {
        await lockGmailLiveSubject(tx, row.subject);
        const account = await productionAccount(tx, row.subject);
        if (
          account.organizationId !== organizationId ||
          (holder === "staging" && account.owner !== "operator")
        ) {
          throw new ORPCError("FORBIDDEN");
        }
        const { state, wake } = await settleHolder(tx, account);
        row.epoch = state.epoch;
        if (wake) {
          wakes.push(wake);
        }
      }
    }
    const [active] = await tx
      .select({ until: max(gmailLivePermit.expiresAt) })
      .from(gmailLivePermit)
      .innerJoin(
        gmailLive,
        eq(gmailLive.googleSubject, gmailLivePermit.googleSubject)
      )
      .where(
        and(
          inArray(
            gmailLivePermit.googleSubject,
            accounts.map((row) => row.subject)
          ),
          lt(gmailLivePermit.epoch, gmailLive.epoch)
        )
      );
    const deadline = Math.max(
      active.until?.getTime() ?? 0,
      ...accounts.map((row) =>
        holder === "staging" && row.grantedAt
          ? row.grantedAt.getTime() + PERMIT_MS
          : 0
      )
    );
    const requested = new Set(input.subjects);
    return {
      canMove,
      epochs: accounts.flatMap(({ subject, epoch }) =>
        requested.has(subject) ? [{ epoch: epoch ?? 0, subject }] : []
      ),
      finishingBy:
        deadline > Date.now() ? new Date(deadline).toISOString() : null,
      holder,
    };
  });
  await Promise.all(wakes.map(async (id) => await onProductionWake?.(id)));
  return status;
};
