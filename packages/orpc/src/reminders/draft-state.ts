import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { gmailComposeOperation } from "@quieter/database/schema";
import { composeSnippetSourceSchema } from "@quieter/mail/compose/schema";
import type { FollowUpReminderIntent } from "@quieter/mail/reminders";
import { reportError } from "@quieter/observability";
import { and, eq, gt, inArray, isNotNull, like, sql } from "drizzle-orm";
import { z } from "zod";

import { assertRateLimit } from "../abuse-protection";
import { decryptSecret, encryptSecret } from "../gmail-mailbox-access";

type DraftScope = {
  mailboxId: string;
  userId: string;
  draftId: string;
};

const DAILY_DRAFT_FIELD_KILOBYTES = 100_000;
const MAX_STORED_DRAFT_FIELD_BYTES = 100_000_000;

const sealedSourceSchema = z.object({
  draftId: z.string(),
  mailboxId: z.string(),
  messageId: z.string(),
  snippetSource: composeSnippetSourceSchema,
  userId: z.string(),
});

/** Free accounts can save drafts too, and we keep these fields for them. */
export const assertRoomForDraftFields = async (
  userId: string,
  snippetSource: z.infer<typeof composeSnippetSourceSchema>
) => {
  // Encryption adds a third.
  const bytes = Buffer.byteLength(JSON.stringify(snippetSource)) * (4 / 3);
  await assertRateLimit({
    cost: Math.ceil(bytes / 1000),
    key: `draft-fields:${userId}`,
    limit: DAILY_DRAFT_FIELD_KILOBYTES,
    message: "You saved very large drafts many times. Try again tomorrow.",
    windowMs: 86_400_000,
  });
};

/**
 * Drafts deleted in Gmail leave their fields here. Over the limit, the oldest
 * drafts lose them and open as plain text and HTML. The stored size is known
 * without reading the fields.
 */
const dropOldestDraftFields = async ({
  mailboxId,
  userId,
}: Pick<DraftScope, "mailboxId" | "userId">) => {
  const stored = db
    .select({
      id: gmailComposeOperation.id,
      total:
        sql<number>`sum(pg_column_size(${gmailComposeOperation.response})) over (order by ${gmailComposeOperation.updatedAt} desc, ${gmailComposeOperation.id})`.as(
          "total"
        ),
    })
    .from(gmailComposeOperation)
    .where(
      and(
        eq(gmailComposeOperation.mailboxId, mailboxId),
        like(gmailComposeOperation.operationKey, `reminder-draft:${userId}:%`),
        isNotNull(gmailComposeOperation.response)
      )
    )
    .as("stored");
  await db
    .update(gmailComposeOperation)
    .set({ response: null })
    .where(
      inArray(
        gmailComposeOperation.id,
        db
          .select({ id: stored.id })
          .from(stored)
          .where(gt(stored.total, MAX_STORED_DRAFT_FIELD_BYTES))
      )
    );
};

export const saveDraftMetadata = async (
  input: DraftScope & {
    intent?: FollowUpReminderIntent;
    messageId?: string;
    snippetSource?: z.infer<typeof composeSnippetSourceSchema>;
  }
) => {
  const now = new Date();
  const { draftId, mailboxId, messageId, snippetSource, userId } = input;
  if (snippetSource && !messageId) {
    throw new Error("Cannot save editable draft fields without a revision.");
  }
  const response =
    snippetSource && messageId
      ? {
          id: draftId,
          messageId,
          sealedSnippetSource: encryptSecret(
            JSON.stringify({
              draftId,
              mailboxId,
              messageId,
              snippetSource,
              userId,
            })
          ),
        }
      : null;
  const metadata = input.intent
    ? { intent: input.intent, userId: input.userId }
    : null;
  await db
    .insert(gmailComposeOperation)
    .values({
      createdAt: now,
      draftId: input.draftId,
      followUpReminder: metadata,
      id: crypto.randomUUID(),
      kind: "save",
      mailboxId: input.mailboxId,
      messageHeaderId: "<metadata@compose.quieter.email>",
      operationKey: `reminder-draft:${input.userId}:${input.draftId}`,
      requestHash: "reminder-metadata",
      response,
      status: "accepted",
      updatedAt: now,
    })
    .onConflictDoUpdate({
      set: { followUpReminder: metadata, response, updatedAt: now },
      target: [
        gmailComposeOperation.mailboxId,
        gmailComposeOperation.operationKey,
      ],
    });
  if (response !== null) {
    await dropOldestDraftFields(input);
  }
};

export const loadDraftMetadata = async (
  input: DraftScope & { messageId?: string }
) => {
  const [row] = await db
    .select({
      metadata: gmailComposeOperation.followUpReminder,
      response: gmailComposeOperation.response,
    })
    .from(gmailComposeOperation)
    .where(
      and(
        eq(gmailComposeOperation.mailboxId, input.mailboxId),
        eq(
          gmailComposeOperation.operationKey,
          `reminder-draft:${input.userId}:${input.draftId}`
        )
      )
    )
    .limit(1);
  const followUpReminder =
    row?.metadata?.userId === input.userId ? row.metadata.intent : undefined;
  const response = row?.response;
  if (
    input.messageId &&
    response?.sealedSnippetSource &&
    response.id === input.draftId &&
    response.messageId === input.messageId
  ) {
    try {
      const source = sealedSourceSchema.parse(
        JSON.parse(decryptSecret(response.sealedSnippetSource))
      );
      if (
        source.mailboxId === input.mailboxId &&
        source.userId === input.userId &&
        source.draftId === input.draftId &&
        source.messageId === input.messageId
      ) {
        return { followUpReminder, snippetSource: source.snippetSource };
      }
    } catch {
      // Avoid exposing draft content in decryption or validation errors.
    }
    reportError(new Error("Could not restore sealed draft fields"), {
      operation: "compose:gmail-draft-fields",
    });
    throw new ORPCError("CONFLICT", {
      message:
        "The editable fields in this draft could not be restored. Try reopening it.",
    });
  }
  return { followUpReminder, snippetSource: undefined };
};

export const removeDraftMetadata = async (input: DraftScope) => {
  await db
    .delete(gmailComposeOperation)
    .where(
      and(
        eq(gmailComposeOperation.mailboxId, input.mailboxId),
        eq(
          gmailComposeOperation.operationKey,
          `reminder-draft:${input.userId}:${input.draftId}`
        )
      )
    )
    .catch(() => {
      reportError(new Error("Could not remove draft metadata"), {
        operation: "compose:remove-draft-metadata",
      });
    });
};
