import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { gmailRuleRun, managedMailRule } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  mutateGmailMessage,
  isGmailRateLimitedError,
  isGmailServiceError,
} from "@quieter/gmail";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import type { ManagedMailboxRuleAction } from "@quieter/mail/mailbox-organization";
import { MAILBOX_LABELS } from "@quieter/mail/messages";
import { and, asc, eq, isNull, lt, sql } from "drizzle-orm";

import { reportMailFailure } from "../mail-failure";
import { snapshotManagedRule } from "../managed-mail/rules/snapshot";
import type { ManagedRuleSnapshot } from "../managed-mail/rules/snapshot";
import { matchesGmailRule } from "./rule-matching";

type RuleContext = {
  accessToken: string;
  assertWorkActive: () => Promise<void>;
  mailboxId: string;
  snapshot: CapturedMailSnapshot;
  userId: string;
};

const changeMessage = async (
  { accessToken, snapshot, assertWorkActive }: RuleContext,
  action: Exclude<
    ManagedMailboxRuleAction,
    { kind: "forward" | "stop-processing" }
  >
) => {
  const update = async (change: Parameters<typeof mutateGmailMessage>[2]) => {
    await assertWorkActive();
    const result = await mutateGmailMessage(accessToken, snapshot.id, change);
    return {
      ...snapshot,
      labelIds: result.labelIds,
      providerRevision: result.historyId ?? snapshot.providerRevision,
    };
  };
  if (action.kind === "move") {
    if (action.destination === "trash") {
      return await update("trash");
    }
    if (snapshot.labelIds.includes(MAILBOX_LABELS.trash)) {
      await update("untrash");
    }
    return await update({
      addLabelIds: [MAILBOX_LABELS[action.destination]],
      removeLabelIds: [
        action.destination === "spam"
          ? MAILBOX_LABELS.inbox
          : MAILBOX_LABELS.spam,
      ],
    });
  }
  if (action.kind === "set-read") {
    return await update(
      action.read
        ? { removeLabelIds: [MAILBOX_LABELS.unread] }
        : { addLabelIds: [MAILBOX_LABELS.unread] }
    );
  }
  return await update({
    addLabelIds: action.addIds,
    removeLabelIds: action.removeIds,
  });
};

const uncertainForward =
  "The forward could not be confirmed. Check Sent before forwarding again.";

const applyActions = async (
  context: RuleContext,
  rule: ManagedRuleSnapshot,
  run: typeof gmailRuleRun.$inferSelect,
  historical: boolean
) => {
  let { snapshot } = context;
  const assertWorkActive = async () => {
    await context.assertWorkActive();
    const [active] = await db
      .select()
      .from(managedMailRule)
      .where(
        and(
          eq(managedMailRule.id, rule.id),
          eq(managedMailRule.mailboxId, context.mailboxId),
          eq(managedMailRule.enabled, true)
        )
      );
    if (
      active === undefined ||
      snapshotManagedRule(active).revision !== rule.revision
    ) {
      throw new ORPCError("CONFLICT", {
        message: "This rule changed before its remaining steps could run.",
      });
    }
  };
  for (let index = run.nextAction; index < rule.actions.length; index += 1) {
    const action = rule.actions[index];
    const current = and(
      eq(gmailRuleRun.id, run.id),
      eq(gmailRuleRun.mailboxId, context.mailboxId),
      eq(gmailRuleRun.nextAction, index),
      isNull(gmailRuleRun.completedAt)
    );
    let operationId: string | null = null;
    try {
      if (action.kind === "forward") {
        const { forwardGmailRule } = await import("./rule-forward");
        operationId =
          index === run.nextAction
            ? (run.forwardOperationId ?? randomUUID())
            : randomUUID();
        if (index !== run.nextAction || run.forwardOperationId === null) {
          const [claim] = await db
            .update(gmailRuleRun)
            .set({
              forwardOperationId: operationId,
              updatedAt: new Date(),
            })
            .where(and(current, isNull(gmailRuleRun.forwardOperationId)))
            .returning({ id: gmailRuleRun.id });
          if (claim === undefined) {
            throw new ORPCError("CONFLICT", { message: uncertainForward });
          }
        }
        await forwardGmailRule({
          ...context,
          action,
          assertWorkActive,
          operationId,
          snapshot,
        });
      } else if (action.kind !== "stop-processing") {
        snapshot = await changeMessage(
          { ...context, assertWorkActive, snapshot },
          action
        );
      }
    } catch (error) {
      const details: unknown = error instanceof ORPCError ? error.data : null;
      const uncertain =
        typeof details === "object" &&
        details !== null &&
        "deliveryUncertain" in details &&
        details.deliveryUncertain === true;
      const permanent =
        uncertain ||
        (isGmailServiceError(error) &&
          [400, 403, 413, 422].includes(error.status) &&
          !isGmailRateLimitedError(error));
      let message =
        "Could not apply this rule. Check its labels and mailbox access.";
      if (uncertain) {
        message = uncertainForward;
      } else if (error instanceof ORPCError && permanent) {
        ({ message } = error);
      }
      await db
        .update(gmailRuleRun)
        .set({
          error: message,
          updatedAt: new Date(),
        })
        .where(current);
      if (!historical && permanent) {
        reportMailFailure(error, "gmail:apply-rule");
        return { failed: true, snapshot };
      }
      throw error;
    }
    const now = new Date();
    const [saved] = await db
      .update(gmailRuleRun)
      .set({
        completedAt: index === rule.actions.length - 1 ? now : null,
        error: null,
        forwardOperationId: null,
        nextAction: index + 1,
        updatedAt: now,
      })
      .where(
        and(
          current,
          operationId === null
            ? isNull(gmailRuleRun.forwardOperationId)
            : eq(gmailRuleRun.forwardOperationId, operationId)
        )
      )
      .returning({ id: gmailRuleRun.id });
    if (saved === undefined) {
      throw new ORPCError("CONFLICT", {
        message: "This rule run changed. Try again.",
      });
    }
  }
  return { failed: false, snapshot };
};

export const applyGmailRules = async (
  context: RuleContext,
  historical?: {
    backfillId: string;
    definition: ManagedRuleSnapshot;
    now: Date;
    allowMatch: boolean;
  }
) => {
  const { mailboxId, userId } = context;
  let { snapshot } = context;
  let matched = false;
  const receivedAt = Number(snapshot.internalDate);
  if (
    snapshot.labelIds.some(
      (label) =>
        label === MAILBOX_LABELS.drafts || label === MAILBOX_LABELS.sent
    ) ||
    (!historical &&
      (!Number.isFinite(receivedAt) ||
        receivedAt <= 0 ||
        receivedAt > Date.now()))
  ) {
    return { matched, snapshot };
  }
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV === "local" &&
    serverEnv.QUIETER_LOCAL_PROVIDER_MODE !== "write"
  ) {
    if (historical) {
      throw new ORPCError("FORBIDDEN", {
        message: "Gmail writes are disabled in this environment.",
      });
    }
    return { matched, snapshot };
  }
  const records = historical
    ? []
    : await db
        .select()
        .from(managedMailRule)
        .where(
          and(
            eq(managedMailRule.mailboxId, mailboxId),
            eq(managedMailRule.enabled, true),
            lt(
              sql`coalesce(${managedMailRule.effectActiveAt}, ${managedMailRule.updatedAt})`,
              new Date(receivedAt)
            )
          )
        )
        .orderBy(asc(managedMailRule.priority), asc(managedMailRule.name));
  const rules = historical
    ? [historical.definition]
    : records.map(snapshotManagedRule);
  const runs = await db
    .select()
    .from(gmailRuleRun)
    .where(
      and(
        eq(gmailRuleRun.mailboxId, mailboxId),
        eq(gmailRuleRun.messageId, snapshot.id)
      )
    );
  const now = historical?.now ?? new Date();
  for (const rule of rules) {
    if (rule.ownerUserId !== userId) {
      throw new ORPCError("FORBIDDEN", {
        message: "The owner of this rule is no longer available.",
      });
    }
    const prior = runs.find(
      (item) => item.ruleId === rule.id && item.revision === rule.revision
    );
    if (!prior && !matchesGmailRule({ definition: rule, now, snapshot })) {
      continue;
    }
    if (historical && !historical.allowMatch && !prior?.completedAt) {
      throw new ORPCError("CONFLICT", {
        message:
          "More messages matched than were approved. Preview the rule again.",
      });
    }
    let run = prior;
    if (!run) {
      [run] = await db
        .insert(gmailRuleRun)
        .values({
          backfillId: historical?.backfillId,
          id: randomUUID(),
          mailboxId,
          messageId: snapshot.id,
          revision: rule.revision,
          ruleId: rule.id,
          updatedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();
    }
    if (run === undefined) {
      throw new ORPCError("CONFLICT", {
        message: "Another run is applying this rule. Try again.",
      });
    }
    if (!run.completedAt) {
      const result = await applyActions(
        { ...context, snapshot },
        rule,
        run,
        historical !== undefined
      );
      ({ snapshot } = result);
      if (result.failed) {
        return { matched: true, snapshot };
      }
    }
    matched = true;
    if (rule.actions.some((action) => action.kind === "stop-processing")) {
      break;
    }
  }
  return { matched, snapshot };
};
