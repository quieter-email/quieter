import { setTimeout as delay } from "node:timers/promises";

import { actionSpecificationSchema } from "@quieter/ai/action-specification";
import type { ChatModel } from "@quieter/ai/chat-models";
import type { AiUsageReport } from "@quieter/ai/chat-usage";
import {
  generateMailActionTitle,
  MAIL_ACTION_DECISION_MODEL,
  shouldRegenerateMailActionTitle,
} from "@quieter/ai/mail-action-decisions";
import { resolveBackgroundModel } from "@quieter/ai/model-config";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db, withRequestDatabaseClient } from "@quieter/database/client";
import {
  mailboxAgentRevision,
  mailboxQuickAction,
} from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, eq, isNotNull, isNull, lt, ne, or } from "drizzle-orm";

import { publishMailUpdate } from "../mail-updates";
import { assertPersonalAgentSettingAccess } from "./authority";
import { reportAgentUsage } from "./usage";

type TitleWork = {
  actionId: string;
  instructionVersion: number;
  mailboxId: string;
  previousInstruction?: string;
  userId: string;
};

const settleTitle = async (input: TitleWork) => {
  const scope = and(
    eq(mailboxQuickAction.id, input.actionId),
    eq(mailboxQuickAction.mailboxId, input.mailboxId),
    eq(mailboxQuickAction.userId, input.userId)
  );
  const current = and(
    scope,
    eq(mailboxQuickAction.instructionVersion, input.instructionVersion),
    eq(mailboxQuickAction.titlePending, true),
    eq(mailboxQuickAction.enabled, true)
  );

  const now = new Date();
  const lease = new Date(now.getTime() + 25_000);
  const [action] = await db
    .update(mailboxQuickAction)
    .set({ titleLeaseUntil: lease })
    .where(
      and(
        current,
        or(
          isNull(mailboxQuickAction.titleLeaseUntil),
          lt(mailboxQuickAction.titleLeaseUntil, now)
        )
      )
    )
    .returning();
  if (action === undefined) {
    const [pending] = await db
      .select({ id: mailboxQuickAction.id })
      .from(mailboxQuickAction)
      .where(current)
      .limit(1);
    return pending === undefined ? "done" : "busy";
  }

  const owned = and(current, eq(mailboxQuickAction.titleLeaseUntil, lease));
  let title: string | undefined;
  let titledInstruction: string | undefined;
  const externalId = `mail-action-title:${action.id}:${input.instructionVersion}`;
  const reportUsage = async (
    suffix: string,
    model: string,
    usage?: AiUsageReport
  ) => {
    if (usage) {
      await reportAgentUsage({
        ...input,
        externalId: `${externalId}:${suffix}`,
        usage: { ...usage, model },
      });
    }
  };

  let decisionUsage: AiUsageReport | undefined;
  let titleUsage: AiUsageReport | undefined;
  let titleModel: ChatModel | undefined;
  try {
    await assertPersonalAgentSettingAccess(action);
    const [revision] = await db
      .select({ specification: mailboxAgentRevision.specification })
      .from(mailboxAgentRevision)
      .where(
        and(
          eq(mailboxAgentRevision.id, action.activeRevisionId),
          eq(mailboxAgentRevision.mailboxId, input.mailboxId),
          eq(mailboxAgentRevision.createdByUserId, input.userId)
        )
      )
      .limit(1);
    const { sourceText: instruction } = actionSpecificationSchema.parse(
      revision?.specification
    );
    const billing = await createMailboxAiBillingContext({
      externalId,
      mailboxId: input.mailboxId,
      usageKind: "mailAction",
      userId: input.userId,
    });
    const previousInstruction =
      action.titleInstruction ??
      input.previousInstruction ??
      (input.instructionVersion > 1 ? instruction : undefined);
    const regenerate =
      previousInstruction === undefined ||
      (await shouldRegenerateMailActionTitle({
        billing,
        instruction,
        onUsage: (usage) => {
          decisionUsage = usage;
        },
        previousInstruction,
        previousTitle: action.title,
      }));
    if (regenerate) {
      const [stillCurrent] = await db
        .select({ id: mailboxQuickAction.id })
        .from(mailboxQuickAction)
        .where(owned)
        .limit(1);
      if (stillCurrent === undefined) {
        return "done";
      }
      const other = await db
        .select({ title: mailboxQuickAction.title })
        .from(mailboxQuickAction)
        .where(
          and(
            eq(mailboxQuickAction.mailboxId, input.mailboxId),
            eq(mailboxQuickAction.userId, input.userId),
            ne(mailboxQuickAction.id, action.id),
            isNotNull(mailboxQuickAction.title)
          )
        )
        .limit(24);
      titleModel = resolveBackgroundModel();
      const generated = await generateMailActionTitle({
        billing,
        instruction,
        onUsage: (usage) => {
          titleUsage = usage;
        },
        otherTitles: other.flatMap((row) =>
          row.title === null ? [] : [row.title]
        ),
      });
      if (generated) {
        title = generated;
        titledInstruction = instruction;
      }
    } else {
      titledInstruction = instruction;
    }
  } catch {
    reportError(new Error("Mailbox action title could not be updated."), {
      operation: "mail-agent:title",
    });
  } finally {
    const [settled] = await db
      .update(mailboxQuickAction)
      .set({
        title,
        titleInstruction: titledInstruction,
        titleLeaseUntil: null,
        titlePending: false,
      })
      .where(owned)
      .returning({ id: mailboxQuickAction.id });
    if (settled === undefined) {
      await db
        .update(mailboxQuickAction)
        .set({ titleLeaseUntil: null })
        .where(and(scope, eq(mailboxQuickAction.titleLeaseUntil, lease)));
    }
    if (settled !== undefined) {
      await publishMailUpdate(
        { mailboxId: input.mailboxId, type: "details.changed" },
        {
          recipientUserIds: [input.userId],
        }
      );
    }
    await reportUsage("gate", MAIL_ACTION_DECISION_MODEL, decisionUsage);
    if (titleModel !== undefined) {
      await reportUsage("title", titleModel, titleUsage);
    }
  }
  return "done";
};

export const scheduleMailActionTitle = async (
  schedule: ((task: Promise<unknown>) => void) | undefined,
  input: TitleWork
) => {
  const work = (async () => {
    try {
      await delay(600);
      const { withPersonalGmailOperation } =
        await import("../personal-gmail/ownership");
      const deadline = Date.now() + 26_000;
      do {
        const outcome = await withRequestDatabaseClient(
          async () =>
            await withPersonalGmailOperation(
              {
                actorUserId: input.userId,
                independent: true,
                mailboxId: input.mailboxId,
                source: "production",
              },
              async () => await settleTitle(input)
            ),
          { independent: schedule !== undefined }
        );
        if (outcome === "done") {
          return;
        }
        await delay(500);
      } while (Date.now() < deadline);
    } catch {
      reportError(new Error("Mailbox action title work could not finish."), {
        operation: "mail-agent:title",
      });
    }
  })();
  if (schedule === undefined) {
    await work;
  } else {
    schedule(work);
  }
};
