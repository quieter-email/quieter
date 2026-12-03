import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { actionSpecificationSchema } from "@quieter/ai/action-specification";
import { db } from "@quieter/database/client";
import {
  mailbox,
  mailboxAgentEffect,
  mailboxAgentRevision,
  mailboxAgentRun,
  mailboxPersonalAgentSetting,
  mailboxQuickAction,
} from "@quieter/database/schema";
import { and, eq, isNull, or, sql } from "drizzle-orm";

import { getMailAutomationAiBudgetStatus } from "../mail-automation/ai-budget";
import type { ReceiveStageOutcome } from "../mail-receive";
import { publishMailUpdate } from "../mail-updates";
import { assertAgentMailboxAccess } from "./access";
import { assertPersonalAgentSettingAccess } from "./authority";
import type { MailAgentIncomingMessage } from "./contracts";

export const enqueueMailAgentMessage = async (
  input: MailAgentIncomingMessage
): Promise<ReceiveStageOutcome<"personal_actions">> => {
  if (!Number.isFinite(input.receivedAt.getTime())) {
    return { reason: "not_admitted", status: "skipped" };
  }
  let admitted = 0;
  const [reviewed, quick] = await Promise.all([
    db
      .select({
        userId: mailboxPersonalAgentSetting.userId,
      })
      .from(mailboxPersonalAgentSetting)
      .where(
        and(
          eq(mailboxPersonalAgentSetting.mailboxId, input.mailboxId),
          eq(mailboxPersonalAgentSetting.enabled, true)
        )
      ),
    db
      .select({ id: mailboxQuickAction.id, userId: mailboxQuickAction.userId })
      .from(mailboxQuickAction)
      .where(
        and(
          eq(mailboxQuickAction.mailboxId, input.mailboxId),
          eq(mailboxQuickAction.enabled, true)
        )
      ),
  ]);
  const budgetByUser = new Map<string, boolean>();
  for (const { id: actionId, userId } of [
    ...reviewed.map((setting) => ({ id: null, userId: setting.userId })),
    ...quick,
  ]) {
    if (!budgetByUser.has(userId)) {
      let allowed = false;
      try {
        const access = await assertAgentMailboxAccess({
          mailboxId: input.mailboxId,
          userId,
        });
        const budget = await getMailAutomationAiBudgetStatus({
          organizationId: access.organizationId,
          userId,
        });
        ({ allowed } = budget);
      } catch (error) {
        if (
          !(
            error instanceof ORPCError &&
            (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")
          )
        ) {
          throw error;
        }
      }
      budgetByUser.set(userId, allowed);
    }
    if (budgetByUser.get(userId) !== true) {
      continue;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Limit database concurrency while durably enqueueing each owner's independent action.
    const queued = await db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
      );
      await tx
        .select({ id: mailbox.id })
        .from(mailbox)
        .where(eq(mailbox.id, input.mailboxId))
        .for("update");
      const [active] =
        actionId === null
          ? await tx
              .select({
                activatedAt: mailboxPersonalAgentSetting.activatedAt,
                activationVersion:
                  mailboxPersonalAgentSetting.activationVersion,
                activeRevisionId: mailboxPersonalAgentSetting.activeRevisionId,
                mailboxId: mailboxPersonalAgentSetting.mailboxId,
                memberId: mailboxPersonalAgentSetting.memberId,
                userId: mailboxPersonalAgentSetting.userId,
              })
              .from(mailboxPersonalAgentSetting)
              .where(
                and(
                  eq(mailboxPersonalAgentSetting.mailboxId, input.mailboxId),
                  eq(mailboxPersonalAgentSetting.userId, userId),
                  eq(mailboxPersonalAgentSetting.enabled, true)
                )
              )
              .limit(1)
              .for("update")
          : await tx
              .select({
                activatedAt: mailboxQuickAction.activatedAt,
                activationVersion: mailboxQuickAction.version,
                activeRevisionId: mailboxQuickAction.activeRevisionId,
                mailboxId: mailboxQuickAction.mailboxId,
                memberId: mailboxQuickAction.memberId,
                userId: mailboxQuickAction.userId,
              })
              .from(mailboxQuickAction)
              .where(
                and(
                  eq(mailboxQuickAction.id, actionId),
                  eq(mailboxQuickAction.mailboxId, input.mailboxId),
                  eq(mailboxQuickAction.userId, userId),
                  eq(mailboxQuickAction.enabled, true)
                )
              )
              .limit(1)
              .for("update");
      if (
        !active?.activatedAt ||
        !active.activeRevisionId ||
        input.receivedAt <= active.activatedAt
      ) {
        return false;
      }
      const [revision] = await tx
        .select({ specification: mailboxAgentRevision.specification })
        .from(mailboxAgentRevision)
        .where(
          and(
            eq(mailboxAgentRevision.id, active.activeRevisionId),
            eq(mailboxAgentRevision.mailboxId, input.mailboxId),
            eq(mailboxAgentRevision.createdByUserId, userId)
          )
        )
        .limit(1);
      const parsed = actionSpecificationSchema.safeParse(
        revision?.specification
      );
      if (
        !parsed.success ||
        parsed.data.mailboxId !== input.mailboxId ||
        parsed.data.trigger.kind !== "mail_received"
      ) {
        return false;
      }
      try {
        await assertPersonalAgentSettingAccess(active, tx);
      } catch (error) {
        if (
          error instanceof ORPCError &&
          (error.code === "NOT_FOUND" || error.code === "FORBIDDEN")
        ) {
          return false;
        }
        throw error;
      }
      if (actionId === null) {
        const [previous] = await tx
          .select({ id: mailboxAgentRun.id })
          .from(mailboxAgentRun)
          .where(
            and(
              eq(mailboxAgentRun.mailboxId, input.mailboxId),
              eq(mailboxAgentRun.actorUserId, userId),
              isNull(mailboxAgentRun.actionId),
              or(
                eq(mailboxAgentRun.messageId, input.messageId),
                and(
                  isNull(mailboxAgentRun.messageId),
                  eq(mailboxAgentRun.threadId, input.threadId),
                  sql`exists (select 1 from ${mailboxAgentEffect} where ${mailboxAgentEffect.runId} = ${mailboxAgentRun.id})`
                )
              )
            )
          )
          .limit(1);
        if (previous !== undefined) {
          return false;
        }
      }
      const now = new Date();
      const [run] = await tx
        .insert(mailboxAgentRun)
        .values({
          actionId,
          actorUserId: userId,
          createdAt: now,
          id: randomUUID(),
          invocationKey:
            actionId === null
              ? `received:${userId}:${input.messageId}`
              : `quick-received:${actionId}:${input.messageId}`,
          mailboxId: input.mailboxId,
          messageId: input.messageId,
          privateResult: true,
          revisionId: active.activeRevisionId,
          settingVersion: active.activationVersion,
          status: "queued",
          threadId: input.threadId,
          triggerKind: actionId === null ? "mail_received" : "quick_received",
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: mailboxAgentRun.id });
      return run !== undefined;
    });
    if (queued) {
      admitted += 1;
      // oxlint-disable-next-line eslint/no-await-in-loop -- Deliver a private update after this owner's durable enqueue commits.
      await publishMailUpdate(
        {
          mailboxId: input.mailboxId,
          threadIds: [input.threadId],
          type: "details.changed",
        },
        { recipientUserIds: [userId] }
      );
    }
  }
  return admitted > 0
    ? { admitted, status: "handed_off" }
    : { reason: "not_admitted", status: "skipped" };
};
