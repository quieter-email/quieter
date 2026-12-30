import { ORPCError } from "@orpc/server";
import { assertHostedStorageRoom } from "@quieter/billing/plan-capacity";
import type { DatabaseTransaction } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import {
  mailbox,
  managedImapEntry,
  managedImapFolder,
  managedMailAttachment,
  managedMailMessage,
  managedMailMessageLabel,
  organization,
} from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { supersedeLockedMailPlacement } from "../../mail/placement-supersession";
import { publishMailboxChange } from "../../mailbox-changes";
import { appendManagedMailboxContentChange } from "../changes";
import { expungeManagedDraft } from "../messages/drafts";
import { IMAP_COPY_PROVIDER_ID_PREFIX } from "../messages/identity";
import { deleteManagedMessages } from "../messages/permanent-deletion";
import { patchManagedMessageState } from "../messages/service";
import { storedTextBytes } from "../messages/stored-text";
import type { ImapFolder, ImapMailboxActor } from "./folders";
import {
  assertImapFolderAccess,
  imapEntryMessageJoin,
  imapFolderCondition,
  imapFolders,
  imapMessageFlags,
  prepareImapMailbox,
} from "./folders";

export type AuthorizeImapWrite = (
  tx: DatabaseTransaction
) => Promise<ImapMailboxActor>;

const lockImapMessages = async (
  tx: DatabaseTransaction,
  actor: ImapMailboxActor,
  folder: ImapFolder,
  uids?: number[]
) =>
  await tx
    .select({
      answered: managedImapEntry.answered,
      deleted: managedImapEntry.deleted,
      direction: managedMailMessage.direction,
      flagged: managedImapEntry.flagged,
      id: managedMailMessage.id,
      isRead: managedMailMessage.isRead,
      providerMessageId: managedMailMessage.providerMessageId,
      threadId: managedMailMessage.threadId,
      uid: managedImapEntry.uid,
      updatedAt: managedMailMessage.updatedAt,
    })
    .from(managedImapEntry)
    .innerJoin(managedMailMessage, imapEntryMessageJoin)
    .where(
      and(
        imapFolderCondition(actor.mailboxId, folder, uids),
        uids === undefined ? eq(managedImapEntry.deleted, true) : undefined
      )
    )
    .orderBy(asc(managedMailMessage.id))
    .limit(501)
    .for("update", { of: [managedMailMessage, managedImapEntry] });

export const storeImapFlags = async (
  actor: ImapMailboxActor,
  input: {
    flags: string[];
    folder: ImapFolder;
    mode: "set" | "add" | "remove";
    uids: number[];
  },
  authorizeWrite: AuthorizeImapWrite
) => {
  const { folder, mode } = input;
  assertImapFolderAccess(actor, folder);
  const flags = new Set(input.flags.map((flag) => flag.toLowerCase()));
  const supported = new Set(["\\seen", "\\answered", "\\flagged"]);
  if (folder !== "Trash" || actor.canDeletePermanently) {
    supported.add("\\deleted");
  }
  if (folder === "Drafts") {
    supported.add("\\draft");
  }
  if ([...flags].some((flag) => !supported.has(flag))) {
    throw new ORPCError("FORBIDDEN", {
      message: "This flag is not writable in this folder.",
    });
  }
  const updatedFlag = (flag: string, value: boolean) => {
    if (mode === "set") {
      return flags.has(flag);
    }
    return flags.has(flag) ? mode === "add" : value;
  };

  await prepareImapMailbox(actor.mailboxId);
  const result = await db.transaction(async (tx) => {
    const current = await authorizeWrite(tx);
    const records = await lockImapMessages(tx, current, folder, input.uids);
    const readIds: string[] = [];
    const unreadIds: string[] = [];
    const messages: { flags: string[]; uid: number }[] = [];
    const changes: {
      kind: "message.labels";
      messageId: string;
      threadId: string;
    }[] = [];
    for (const record of records) {
      const state = {
        answered: updatedFlag("\\answered", record.answered),
        deleted:
          folder !== "Trash" || current.canDeletePermanently
            ? updatedFlag("\\deleted", record.deleted)
            : record.deleted,
        flagged: updatedFlag("\\flagged", record.flagged),
      };
      const isRead = updatedFlag("\\seen", record.isRead);
      messages.push({
        flags: imapMessageFlags(folder, { ...state, isRead }),
        uid: record.uid,
      });
      const imapFlagsChanged =
        state.answered !== record.answered ||
        state.deleted !== record.deleted ||
        state.flagged !== record.flagged;
      if (imapFlagsChanged) {
        await tx
          .update(managedImapEntry)
          .set(state)
          .where(
            and(
              eq(managedImapEntry.mailboxId, current.mailboxId),
              eq(managedImapEntry.messageId, record.id)
            )
          );
      }
      if (isRead !== record.isRead) {
        (isRead ? readIds : unreadIds).push(record.id);
      }
      if (imapFlagsChanged || isRead !== record.isRead) {
        changes.push({
          kind: "message.labels",
          messageId: record.id,
          threadId: record.threadId,
        });
      }
    }
    for (const [isRead, messageIds] of [
      [true, readIds],
      [false, unreadIds],
    ] as const) {
      if (messageIds.length > 0) {
        await patchManagedMessageState(tx, {
          mailboxId: current.mailboxId,
          messageIds,
          now: new Date(),
          patch: { isRead },
          userId: current.userId,
        });
      }
    }
    const committed =
      changes.length === 0
        ? null
        : await appendManagedMailboxContentChange(tx, {
            changes,
            mailboxId: current.mailboxId,
          });
    return { committed, messages };
  });
  await publishMailboxChange(result.committed);
  return { messages: result.messages };
};

/**
 * A copy shares the original file, but its text and search data are stored in
 * the database again. The limit is shared by every mailbox on one bill.
 */
const DAILY_IMAP_COPY_KILOBYTES = 500_000;
const MINIMUM_IMAP_COPY_BYTES = 20_000;

const countImapCopies = async (
  tx: DatabaseTransaction,
  input: { mailboxId: string; messageIds: string[] }
) => {
  const [copied] = await tx
    .select({
      kilobytes:
        sql`ceil(sum(greatest(${MINIMUM_IMAP_COPY_BYTES}, ${storedTextBytes})) / 1000.0)`.mapWith(
          Number
        ),
      payer: organization.billingOwnerUserId,
      team: mailbox.organizationId,
    })
    .from(managedMailMessage)
    .innerJoin(mailbox, eq(mailbox.id, managedMailMessage.mailboxId))
    .leftJoin(organization, eq(organization.id, mailbox.organizationId))
    .where(
      and(
        eq(managedMailMessage.mailboxId, input.mailboxId),
        inArray(managedMailMessage.id, input.messageIds)
      )
    )
    .groupBy(organization.billingOwnerUserId, mailbox.organizationId);
  if (copied === undefined) {
    return;
  }
  const { allowed } = await consumeRateLimit(
    {
      cost: copied.kilobytes,
      key: `imap:copy:${copied.payer ?? copied.team ?? input.mailboxId}`,
      limit: DAILY_IMAP_COPY_KILOBYTES,
      windowMs: 86_400_000,
    },
    tx
  );
  if (!allowed) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message:
        "This account reached its daily limit for copied messages. Move them instead, or try again tomorrow.",
    });
  }
};

export const transferImapMessages = async (
  actor: ImapMailboxActor,
  input: {
    destination: ImapFolder;
    folder: ImapFolder;
    move: boolean;
    uids: number[];
  },
  authorizeWrite: AuthorizeImapWrite
) => {
  const { destination, folder } = input;
  assertImapFolderAccess(actor, folder);
  assertImapFolderAccess(actor, destination);
  if (folder === "Drafts" || destination === "Drafts") {
    throw new ORPCError("FORBIDDEN", {
      message: "Use the draft editor to add or replace drafts.",
    });
  }
  if (input.move && destination === folder) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Move messages to a different folder.",
    });
  }
  const mailboxState = imapFolders[destination].state;
  if (!input.move) {
    const [copied] = await db
      .select({ organizationId: mailbox.organizationId })
      .from(mailbox)
      .where(eq(mailbox.id, actor.mailboxId))
      .limit(1);
    if (copied !== undefined && copied.organizationId !== null) {
      await assertHostedStorageRoom(copied.organizationId);
    }
  }
  await prepareImapMailbox(actor.mailboxId);
  const result = await db.transaction(async (tx) => {
    const current = await authorizeWrite(tx);
    const locked = await lockImapMessages(tx, current, folder, input.uids);
    const records = locked.toSorted((a, b) => a.uid - b.uid);
    if (
      records.some(
        ({ direction }) =>
          ((destination === "INBOX" || destination === "Archive") &&
            direction !== "inbound") ||
          (destination === "Sent" && direction !== "outbound")
      )
    ) {
      throw new ORPCError("FORBIDDEN", {
        message: "These messages cannot be placed in that folder.",
      });
    }
    const [target] = await tx
      .select({ uidValidity: managedImapFolder.uidValidity })
      .from(managedImapFolder)
      .where(
        and(
          eq(managedImapFolder.mailboxId, current.mailboxId),
          eq(managedImapFolder.name, destination)
        )
      );
    if (target === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Folder not found." });
    }
    const now = new Date();
    const destinationIds: string[] = [];
    const changes: {
      kind: "message.added" | "message.labels";
      messageId: string;
      threadId: string;
    }[] = [];
    if (input.move) {
      const messageIds = records.map(({ id }) => id);
      destinationIds.push(...messageIds);
      for (const { id, threadId } of records) {
        await patchManagedMessageState(tx, {
          mailboxId: current.mailboxId,
          messageIds: [id],
          now,
          patch: { mailboxState },
          userId: current.userId,
        });
        changes.push({ kind: "message.labels", messageId: id, threadId });
      }
    } else {
      await countImapCopies(tx, {
        mailboxId: current.mailboxId,
        messageIds: records.map(({ id }) => id),
      });
      for (const record of records) {
        const [source] = await tx
          .select()
          .from(managedMailMessage)
          .where(
            and(
              eq(managedMailMessage.mailboxId, current.mailboxId),
              eq(managedMailMessage.id, record.id)
            )
          );
        if (source === undefined) {
          throw new ORPCError("CONFLICT", {
            message: "A selected message changed.",
          });
        }
        const messageId = crypto.randomUUID();
        await tx.insert(managedMailMessage).values({
          ...source,
          id: messageId,
          mailboxState,
          providerMessageId: `${IMAP_COPY_PROVIDER_ID_PREFIX}${messageId}`,
          updatedAt: now,
        });
        await tx.execute(sql`
          insert into ${managedMailAttachment}
            ("contentId", "createdAt", "fileName", id, inline, "mailboxId", "messageId", "mimeType", "normalizedFileName", "partIndex", size)
          select "contentId", ${now.toISOString()}::timestamp, "fileName", gen_random_uuid()::text, inline, "mailboxId", ${messageId}, "mimeType", "normalizedFileName", "partIndex", size
          from ${managedMailAttachment} where "mailboxId" = ${current.mailboxId} and "messageId" = ${record.id}
        `);
        await tx.execute(sql`
          insert into ${managedMailMessageLabel}
            ("assignedByUserId", "createdAt", id, "labelId", "mailboxId", "messageId", source)
          select ${current.userId}, ${now.toISOString()}::timestamp, gen_random_uuid()::text, "labelId", "mailboxId", ${messageId}, 'inherited'
          from ${managedMailMessageLabel} where "mailboxId" = ${current.mailboxId} and "messageId" = ${record.id}
        `);
        await tx
          .update(managedImapEntry)
          .set({
            answered: record.answered,
            deleted: destination !== "Trash" && record.deleted,
            flagged: record.flagged,
          })
          .where(
            and(
              eq(managedImapEntry.mailboxId, current.mailboxId),
              eq(managedImapEntry.messageId, messageId)
            )
          );
        destinationIds.push(messageId);
        changes.push({
          kind: "message.added",
          messageId,
          threadId: record.threadId,
        });
      }
    }

    if (input.move && changes.length > 0) {
      await supersedeLockedMailPlacement(tx, {
        mailboxId: current.mailboxId,
        provider: "managed",
        snoozeScope:
          destination === "INBOX"
            ? "thread"
            : { hiddenMessageIds: destinationIds },
        threadIds: [...new Set(changes.map(({ threadId }) => threadId))],
      });
    }
    const assigned = await tx
      .select({ id: managedImapEntry.messageId, uid: managedImapEntry.uid })
      .from(managedImapEntry)
      .where(
        and(
          eq(managedImapEntry.mailboxId, current.mailboxId),
          eq(managedImapEntry.folder, destination),
          inArray(managedImapEntry.messageId, destinationIds)
        )
      );
    const byId = new Map(assigned.map(({ id, uid }) => [id, uid]));
    const destinationUids: number[] = [];
    for (const id of destinationIds) {
      const uid = byId.get(id);
      if (uid === undefined) {
        throw new ORPCError("CONFLICT", {
          message: "The destination folder changed.",
        });
      }
      destinationUids.push(uid);
    }
    const committed =
      changes.length === 0
        ? null
        : await appendManagedMailboxContentChange(tx, {
            changes,
            mailboxId: current.mailboxId,
          });
    return {
      committed,
      destinationUids,
      sourceUids: records.map(({ uid }) => uid),
      uidValidity: target.uidValidity,
    };
  });
  await publishMailboxChange(result.committed);
  return {
    destinationUids: result.destinationUids,
    sourceUids: result.sourceUids,
    uidValidity: result.uidValidity,
  };
};

export const expungeImapMessages = async (
  actor: ImapMailboxActor,
  input: { folder: ImapFolder; uids?: number[] },
  authorizeWrite: AuthorizeImapWrite
) => {
  const { folder } = input;
  assertImapFolderAccess(actor, folder);
  if (folder === "Trash" && !actor.canDeletePermanently) {
    return { uids: [] };
  }
  await prepareImapMailbox(actor.mailboxId);
  const result = await db.transaction(async (tx) => {
    const current = await authorizeWrite(tx);
    const locked = await lockImapMessages(tx, current, folder, input.uids);
    const marked = locked.filter(({ deleted }) => deleted);
    if (marked.length > 500) {
      throw new ORPCError("TOO_MANY_REQUESTS", {
        message: "Expunge fewer messages at a time.",
      });
    }
    if (folder === "Drafts" || marked.length === 0) {
      return { changed: null, marked };
    }
    const messageIds = marked.map(({ id }) => id);
    if (folder === "Trash") {
      if (!current.canDeletePermanently) {
        return { changed: null, marked: [] };
      }
      const deleted = await deleteManagedMessages(tx, {
        mailboxId: current.mailboxId,
        messageIds,
      });
      if (deleted.length === 0) {
        return { changed: null, marked: [] };
      }
      const deletedIds = new Set(deleted.map(({ id }) => id));
      const changed = await appendManagedMailboxContentChange(tx, {
        changes: deleted.map(({ id, threadId }) => ({
          kind: "message.deleted",
          messageId: id,
          threadId,
        })),
        mailboxId: current.mailboxId,
      });
      return { changed, marked: marked.filter(({ id }) => deletedIds.has(id)) };
    }
    await patchManagedMessageState(tx, {
      mailboxId: current.mailboxId,
      messageIds,
      now: new Date(),
      patch: { mailboxState: "trash" },
      userId: current.userId,
    });
    await supersedeLockedMailPlacement(tx, {
      mailboxId: current.mailboxId,
      provider: "managed",
      snoozeScope: { hiddenMessageIds: messageIds },
      threadIds: [...new Set(marked.map(({ threadId }) => threadId))],
    });
    const changed = await appendManagedMailboxContentChange(tx, {
      changes: marked.map(({ id, threadId }) => ({
        kind: "message.labels",
        messageId: id,
        threadId,
      })),
      mailboxId: current.mailboxId,
    });
    return { changed, marked };
  });
  await publishMailboxChange(result.changed);
  const removed: number[] = [];
  if (folder === "Drafts") {
    for (const record of result.marked) {
      try {
        const { deleted } = await expungeManagedDraft({
          authorizeWrite,
          baseRevision: record.updatedAt.toISOString(),
          canDelete: async (tx, messageId) => {
            const [current] = await tx
              .select({ deleted: managedImapEntry.deleted })
              .from(managedImapEntry)
              .where(
                and(
                  imapFolderCondition(actor.mailboxId, folder, [record.uid]),
                  eq(managedImapEntry.messageId, messageId)
                )
              )
              .for("update");
            return current?.deleted ?? false;
          },
          draftId: record.providerMessageId,
          mailboxId: actor.mailboxId,
          userId: actor.userId,
        });
        if (deleted) {
          removed.push(record.uid);
        }
      } catch (error) {
        if (removed.length === 0) {
          throw error;
        }
        let failureStatus = 503;
        if (error instanceof ORPCError && error.status < 500) {
          failureStatus = error.status;
        } else {
          reportError(error, { operation: "managed-imap:expunge" });
        }
        return { failureStatus, uids: removed };
      }
    }
  } else {
    removed.push(...result.marked.map(({ uid }) => uid));
  }
  return {
    uids: removed.toSorted((a, b) => a - b),
  };
};
