import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailboxPersonalContextOwner } from "@quieter/database/mailbox-ownership";
import { mailbox, semanticIndexRequest } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, eq, gt, inArray, isNotNull, notExists, sql } from "drizzle-orm";

import { listMailUpdateRecipients } from "./mail-updates";
import { productionOwnedMailboxFilter } from "./mailbox/automation-scope";
import { withMailboxReadEffects } from "./personal-gmail/admission";
import { requestSearchPreparation } from "./semantic-index-request";

export const enrollMailboxSearch = async (input: {
  mailboxId: string;
  userId?: string;
}) => {
  const [box] = await db
    .select({
      personalContextOwnerId: mailboxPersonalContextOwner,
      provider: mailbox.provider,
    })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.id, input.mailboxId),
        eq(mailbox.status, "connected"),
        isNotNull(mailbox.organizationId)
      )
    )
    .limit(1);
  if (box === undefined) {
    return false;
  }

  const ownerId = box.personalContextOwnerId;
  const userIds =
    box.provider === "managed" || ownerId === null
      ? await listMailUpdateRecipients(input.mailboxId)
      : [ownerId];
  if (
    userIds.length === 0 ||
    (input.userId !== undefined && !userIds.includes(input.userId))
  ) {
    return false;
  }
  const [existing] = await db
    .select({ userId: semanticIndexRequest.userId })
    .from(semanticIndexRequest)
    .where(
      and(
        eq(semanticIndexRequest.mailboxId, input.mailboxId),
        eq(semanticIndexRequest.kind, "mail"),
        inArray(semanticIndexRequest.userId, userIds)
      )
    )
    .limit(1);
  if (existing !== undefined) {
    return false;
  }

  const userId =
    input.userId ??
    (ownerId !== null && userIds.includes(ownerId)
      ? ownerId
      : userIds.toSorted().at(0));
  if (userId === undefined) {
    return false;
  }
  try {
    return await requestSearchPreparation({
      automatic: true,
      importRecent: box.provider === "gmail",
      kind: "mail",
      mailboxId: input.mailboxId,
      userId,
    });
  } catch (error) {
    if (
      error instanceof ORPCError &&
      (error.code === "FORBIDDEN" || error.code === "NOT_FOUND")
    ) {
      return false;
    }
    throw error;
  }
};

export const enrollMailboxSearchPage = async (cursor: string | null) => {
  const pageSize = 10;
  const boxes = await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.status, "connected"),
        isNotNull(mailbox.organizationId),
        productionOwnedMailboxFilter(mailbox.id),
        cursor === null ? undefined : gt(mailbox.id, cursor),
        notExists(
          db
            .select({ userId: semanticIndexRequest.userId })
            .from(semanticIndexRequest)
            .where(
              and(
                eq(semanticIndexRequest.mailboxId, mailbox.id),
                eq(semanticIndexRequest.kind, "mail"),
                sql`${semanticIndexRequest.userId} = (${mailboxPersonalContextOwner})`
              )
            )
        )
      )
    )
    .orderBy(mailbox.id)
    .limit(pageSize);
  for (const box of boxes) {
    try {
      await withMailboxReadEffects(
        box.id,
        async () => await enrollMailboxSearch({ mailboxId: box.id })
      );
    } catch (error) {
      reportError(error, { operation: "semantic-index:enrollment" });
    }
  }
  return boxes.length === pageSize ? (boxes.at(-1)?.id ?? null) : null;
};
