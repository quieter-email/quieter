import { ORPCError } from "@orpc/server";
import { actionSpecificationSchema } from "@quieter/ai/action-specification";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import { db } from "@quieter/database/client";
import {
  mailbox,
  mailboxAgentRevision,
  mailboxAgentRun,
  mailboxPersonalAgentSetting,
  mailboxQuickAction,
} from "@quieter/database/schema";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";

import { assertAgentMailboxAccess } from "./access";

export const actionConnectionIds = (specification: ActionSpecification) => [
  ...new Set([
    ...specification.connectors.map((connector) => connector.connectionId),
    ...(specification.automation?.connectionIds ?? []),
  ]),
];

export const pausePersonalAgentConnections = async (
  input: {
    connectionIds: string[];
    userId: string;
    disconnectMailboxId?: string;
  },
  database: Pick<typeof db, "select" | "update">
) => {
  if (!input.connectionIds.length) {
    return;
  }
  const quickSettings = await database
    .select({ mailboxId: mailboxQuickAction.mailboxId })
    .from(mailboxQuickAction)
    .where(eq(mailboxQuickAction.userId, input.userId));
  const settings = await database
    .select({ mailboxId: mailboxPersonalAgentSetting.mailboxId })
    .from(mailboxPersonalAgentSetting)
    .where(eq(mailboxPersonalAgentSetting.userId, input.userId));
  // Disconnect and connector revocation must acquire the same mailbox locks
  // in the same order, including a mailbox that has no Actions of its own.
  const lockIds = [...settings, ...quickSettings].map(
    (setting) => setting.mailboxId
  );
  if (input.disconnectMailboxId) {
    lockIds.push(input.disconnectMailboxId);
  }
  if (!lockIds.length) {
    return;
  }
  await database
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(inArray(mailbox.id, lockIds))
    .orderBy(asc(mailbox.id))
    .for("update");
  if (!settings.length && !quickSettings.length) {
    return;
  }
  const quick = await database
    .select({
      id: mailboxQuickAction.id,
      specification: mailboxAgentRevision.specification,
    })
    .from(mailboxQuickAction)
    .innerJoin(
      mailboxAgentRevision,
      and(
        eq(mailboxAgentRevision.id, mailboxQuickAction.activeRevisionId),
        eq(mailboxAgentRevision.mailboxId, mailboxQuickAction.mailboxId),
        eq(mailboxAgentRevision.createdByUserId, input.userId)
      )
    )
    .where(
      and(
        eq(mailboxQuickAction.userId, input.userId),
        eq(mailboxQuickAction.enabled, true)
      )
    )
    .for("update");
  const revoked = new Set(input.connectionIds);
  const shouldPause = ({ specification }: { specification: unknown }) => {
    const parsed = actionSpecificationSchema.safeParse(specification);
    return (
      !parsed.success ||
      actionConnectionIds(parsed.data).some((id) => revoked.has(id))
    );
  };
  const pauseIds = quick.filter(shouldPause).map(({ id }) => id);
  if (pauseIds.length) {
    await database
      .update(mailboxQuickAction)
      .set({
        enabled: false,
        updatedAt: new Date(),
        version: sql`${mailboxQuickAction.version} + 1`,
      })
      .where(
        and(
          eq(mailboxQuickAction.userId, input.userId),
          inArray(
            mailboxQuickAction.mailboxId,
            quickSettings.map(({ mailboxId }) => mailboxId)
          ),
          inArray(mailboxQuickAction.id, pauseIds)
        )
      );
  }
  const active = await database
    .select({
      setting: mailboxPersonalAgentSetting,
      specification: mailboxAgentRevision.specification,
    })
    .from(mailboxPersonalAgentSetting)
    .innerJoin(
      mailboxAgentRevision,
      and(
        eq(
          mailboxAgentRevision.id,
          mailboxPersonalAgentSetting.activeRevisionId
        ),
        eq(
          mailboxAgentRevision.mailboxId,
          mailboxPersonalAgentSetting.mailboxId
        ),
        eq(mailboxAgentRevision.createdByUserId, input.userId)
      )
    )
    .where(
      and(
        eq(mailboxPersonalAgentSetting.userId, input.userId),
        eq(mailboxPersonalAgentSetting.enabled, true)
      )
    )
    .for("update");
  const mailboxIds = active
    .filter(shouldPause)
    .map((row) => row.setting.mailboxId);
  if (mailboxIds.length > 0) {
    await database
      .update(mailboxPersonalAgentSetting)
      .set({
        activationVersion: sql`${mailboxPersonalAgentSetting.version} + 1`,
        enabled: false,
        updatedAt: new Date(),
        version: sql`${mailboxPersonalAgentSetting.version} + 1`,
      })
      .where(
        and(
          eq(mailboxPersonalAgentSetting.userId, input.userId),
          inArray(mailboxPersonalAgentSetting.mailboxId, mailboxIds)
        )
      );
  }
};

export const assertPersonalAgentSettingAccess = async (
  setting: Pick<
    typeof mailboxPersonalAgentSetting.$inferSelect,
    "mailboxId" | "memberId" | "userId"
  >,
  database: Pick<typeof db, "select"> = db,
  saveDraft = false
) => {
  const access = await assertAgentMailboxAccess(
    { mailboxId: setting.mailboxId, saveDraft, userId: setting.userId },
    database
  );
  if (access.memberId !== setting.memberId) {
    throw new ORPCError("FORBIDDEN", {
      message: "Your inbox access changed. Review your action again.",
    });
  }
  return access;
};

export const assertMailAgentRunAuthority = async (
  run: typeof mailboxAgentRun.$inferSelect & { leaseToken: string },
  database: Pick<typeof db, "select"> = db,
  lock = false
) => {
  if (lock) {
    await database
      .select({ id: mailbox.id })
      .from(mailbox)
      .where(eq(mailbox.id, run.mailboxId))
      .for("update");
  }
  const query =
    typeof run.actionId === "string"
      ? database
          .select({
            mailboxId: mailboxQuickAction.mailboxId,
            memberId: mailboxQuickAction.memberId,
            semanticRestriction: mailboxQuickAction.semanticRestriction,
            userId: mailboxQuickAction.userId,
          })
          .from(mailboxQuickAction)
          .where(
            and(
              eq(mailboxQuickAction.id, run.actionId),
              eq(mailboxQuickAction.mailboxId, run.mailboxId),
              eq(mailboxQuickAction.userId, run.actorUserId),
              eq(mailboxQuickAction.activeRevisionId, run.revisionId),
              eq(mailboxQuickAction.enabled, true),
              eq(mailboxQuickAction.version, run.settingVersion)
            )
          )
          .limit(1)
      : database
          .select({
            mailboxId: mailboxPersonalAgentSetting.mailboxId,
            memberId: mailboxPersonalAgentSetting.memberId,
            semanticRestriction: sql<string>`''`,
            userId: mailboxPersonalAgentSetting.userId,
          })
          .from(mailboxPersonalAgentSetting)
          .where(
            and(
              eq(mailboxPersonalAgentSetting.mailboxId, run.mailboxId),
              eq(mailboxPersonalAgentSetting.userId, run.actorUserId),
              eq(mailboxPersonalAgentSetting.activeRevisionId, run.revisionId),
              eq(mailboxPersonalAgentSetting.enabled, true),
              eq(
                mailboxPersonalAgentSetting.activationVersion,
                run.settingVersion
              )
            )
          )
          .limit(1);
  const [setting] = await (lock ? query.for("update") : query);
  if (setting === undefined || !run.privateResult) {
    throw new ORPCError("FORBIDDEN", {
      message: "Your action was paused or replaced before it finished.",
    });
  }
  const [revision] = await database
    .select({ id: mailboxAgentRevision.id })
    .from(mailboxAgentRevision)
    .where(
      and(
        eq(mailboxAgentRevision.id, run.revisionId),
        eq(mailboxAgentRevision.mailboxId, run.mailboxId),
        eq(mailboxAgentRevision.createdByUserId, run.actorUserId)
      )
    )
    .limit(1);
  if (revision === undefined) {
    throw new ORPCError("FORBIDDEN", {
      message: "Review your own action before running it.",
    });
  }
  const leaseQuery = database
    .select({ id: mailboxAgentRun.id })
    .from(mailboxAgentRun)
    .where(
      and(
        eq(mailboxAgentRun.id, run.id),
        eq(mailboxAgentRun.mailboxId, run.mailboxId),
        eq(mailboxAgentRun.actorUserId, run.actorUserId),
        eq(mailboxAgentRun.leaseToken, run.leaseToken),
        eq(mailboxAgentRun.status, "running"),
        gt(mailboxAgentRun.leaseExpiresAt, new Date())
      )
    )
    .limit(1);
  const [lease] = await (lock ? leaseQuery.for("update") : leaseQuery);
  if (lease === undefined) {
    throw new ORPCError("CONFLICT", {
      message: "This action no longer owns its run.",
    });
  }
  return {
    ...(await assertPersonalAgentSettingAccess(setting, database)),
    semanticRestriction: setting.semanticRestriction,
  };
};
