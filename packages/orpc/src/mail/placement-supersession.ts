import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mailbox,
  mailPlacementOperation,
  mailSnooze,
} from "@quieter/database/schema";
import type { MailCommandSnoozeVersion } from "@quieter/database/schema";
import { and, eq, inArray, or, sql } from "drizzle-orm";

import { MAIL_SNOOZE_LIVE_STATUSES } from "../snooze/state";

export const supersedeLockedMailPlacement = async (
  tx: DatabaseTransaction,
  input: {
    mailboxId: string;
    matchHiddenMessageIdsOnly?: boolean;
    messageIds?: string[];
    provider: "gmail" | "managed";
    retireSnoozes?: boolean;
    snoozes?: readonly MailCommandSnoozeVersion[];
    threadIds: string[];
  }
) => {
  const { threadIds, messageIds: requestedMessageIds = [] } = input;
  const messageConditions = requestedMessageIds.map(
    (id) =>
      sql`(${mailPlacementOperation.messageIds} @> ${JSON.stringify([id])}::text::jsonb or ${mailPlacementOperation.requestedMessageIds} @> ${JSON.stringify([id])}::text::jsonb)`
  );
  const hiddenMessageConditions = requestedMessageIds.map(
    (id) =>
      sql`${mailSnooze.hiddenMessageIds} @> ${JSON.stringify([id])}::text::jsonb`
  );
  const targetCondition =
    requestedMessageIds.length === 0
      ? inArray(mailPlacementOperation.threadId, threadIds)
      : or(
          ...(threadIds.length > 0
            ? [inArray(mailPlacementOperation.threadId, threadIds)]
            : []),
          ...messageConditions
        );
  const retireSnoozes = input.retireSnoozes !== false;
  await tx
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(eq(mailbox.id, input.mailboxId))
    .for("no key update");
  const retired =
    retireSnoozes && threadIds.length > 0
      ? await tx
          .update(mailSnooze)
          .set({
            code: "newer_intent",
            leaseToken: null,
            leaseUntil: null,
            message: null,
            nextWakeAt: null,
            status: "superseded",
            updatedAt: new Date(),
            version: sql`${mailSnooze.version} + 1`,
          })
          .where(
            and(
              eq(mailSnooze.mailboxId, input.mailboxId),
              inArray(mailSnooze.threadId, threadIds),
              inArray(mailSnooze.status, MAIL_SNOOZE_LIVE_STATUSES),
              input.snoozes === undefined
                ? undefined
                : (or(
                    ...input.snoozes.map(({ id, version }) =>
                      and(
                        eq(mailSnooze.id, id),
                        eq(mailSnooze.version, version)
                      )
                    )
                  ) ?? sql`false`),
              input.matchHiddenMessageIdsOnly === true &&
                hiddenMessageConditions.length > 0
                ? or(...hiddenMessageConditions)
                : undefined
            )
          )
          .returning({ threadId: mailSnooze.threadId })
      : [];
  const superseded =
    input.snoozes === undefined
      ? await tx
          .update(mailPlacementOperation)
          .set({
            code: "newer_intent",
            message:
              "A newer action changed this conversation. Refresh to see its current state.",
            status: "superseded",
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(mailPlacementOperation.mailboxId, input.mailboxId),
              inArray(mailPlacementOperation.status, ["pending", "submitting"]),
              targetCondition
            )
          )
          .returning({ id: mailPlacementOperation.id })
      : [];
  const interrupted =
    input.provider === "managed" && superseded.length > 0
      ? await tx
          .select({ threadId: mailSnooze.threadId })
          .from(mailSnooze)
          .where(
            and(
              eq(mailSnooze.mailboxId, input.mailboxId),
              inArray(mailSnooze.status, MAIL_SNOOZE_LIVE_STATUSES),
              or(
                inArray(
                  mailSnooze.hideOperationId,
                  superseded.map(({ id }) => id)
                ),
                inArray(
                  mailSnooze.returnOperationId,
                  superseded.map(({ id }) => id)
                )
              )
            )
          )
      : [];
  const affected = [...retired, ...interrupted];
  return affected.map(({ threadId }) => threadId);
};
