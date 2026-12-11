import { setTimeout as delay } from "node:timers/promises";

import { ORPCError } from "@orpc/server";
import type { DatabaseTransaction } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import {
  mailbox,
  managedImapEntry,
  managedImapFolder,
  managedImapSubscription,
  managedMailMessage,
} from "@quieter/database/schema";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

export const imapFolders = {
  Archive: { specialUse: "\\Archive", state: "done" },
  Drafts: { specialUse: "\\Drafts", state: "draft" },
  INBOX: { specialUse: null, state: "active" },
  Sent: { specialUse: "\\Sent", state: "active" },
  Spam: { specialUse: "\\Junk", state: "spam" },
  Trash: { specialUse: "\\Trash", state: "trash" },
} as const;

export type ImapFolder = keyof typeof imapFolders;
export type ImapMailboxActor = {
  canWrite: boolean;
  mailboxId: string;
  userId: string;
};

export const maxImapMessageBytes = 10 * 1024 * 1024;
const maxFolderMessages = 20_000;

export const imapEntryMessageJoin = and(
  eq(managedImapEntry.mailboxId, managedMailMessage.mailboxId),
  eq(managedImapEntry.messageId, managedMailMessage.id)
);

export const imapFolderCondition = (
  mailboxId: string,
  folder: ImapFolder,
  uids?: number[]
) =>
  and(
    eq(managedImapEntry.mailboxId, mailboxId),
    eq(managedImapEntry.folder, folder),
    uids === undefined ? undefined : inArray(managedImapEntry.uid, uids)
  );

export const assertImapFolderAccess = (
  actor: ImapMailboxActor,
  folder: ImapFolder
) => {
  if (folder === "Drafts" && !actor.canWrite) {
    throw new ORPCError("NOT_FOUND", { message: "Folder not found." });
  }
};

export const prepareImapMailbox = async (mailboxId: string) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await db.execute(
        sql`select public.prepare_managed_imap_mailbox(${mailboxId})`
      );
      return;
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      if (
        !(cause instanceof Error && "code" in cause && cause.code === "55P03")
      ) {
        throw error;
      }
      if (attempt === 2) {
        throw new ORPCError("SERVICE_UNAVAILABLE", {
          message: "The mailbox is busy. Try again shortly.",
        });
      }
      await delay(50 * (attempt + 1));
    }
  }
};

export const assertImapFolderCapacity = async (
  tx: DatabaseTransaction,
  mailboxId: string,
  folder: ImapFolder
) => {
  // The projection holds the mailbox revision lock until this transaction commits.
  const [overflow] = await tx
    .select({ uid: managedImapEntry.uid })
    .from(managedImapEntry)
    .where(imapFolderCondition(mailboxId, folder))
    .orderBy(asc(managedImapEntry.uid))
    .limit(1)
    .offset(maxFolderMessages);
  if (overflow !== undefined) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: "The destination folder is full.",
    });
  }
};

export const listImapFolders = async (actor: ImapMailboxActor) => {
  const subscriptions = await db
    .select()
    .from(managedImapSubscription)
    .where(
      and(
        eq(managedImapSubscription.mailboxId, actor.mailboxId),
        eq(managedImapSubscription.userId, actor.userId)
      )
    );
  const subscribed = new Map(
    subscriptions.map((row) => [row.folder, row.subscribed])
  );
  const names: ImapFolder[] = ["INBOX", "Sent", "Archive", "Spam", "Trash"];
  if (actor.canWrite) {
    names.push("Drafts");
  }
  return {
    folders: names.map((name) => ({
      name,
      specialUse: imapFolders[name].specialUse,
      subscribed: subscribed.get(name) ?? true,
    })),
  };
};

export const setImapSubscription = async (
  actor: ImapMailboxActor,
  folder: ImapFolder,
  subscribed: boolean
) => {
  assertImapFolderAccess(actor, folder);
  await db
    .insert(managedImapSubscription)
    .values({
      folder,
      mailboxId: actor.mailboxId,
      subscribed,
      userId: actor.userId,
    })
    .onConflictDoUpdate({
      set: { subscribed },
      target: [
        managedImapSubscription.mailboxId,
        managedImapSubscription.userId,
        managedImapSubscription.folder,
      ],
    });
  return {};
};

export const readImapRevision = async (actor: ImapMailboxActor) => {
  const [record] = await db
    .select({ revision: mailbox.contentRevision })
    .from(mailbox)
    .where(eq(mailbox.id, actor.mailboxId));
  if (record === undefined) {
    throw new ORPCError("UNAUTHORIZED");
  }
  return { canWrite: actor.canWrite, revision: String(record.revision) };
};

export const imapMessageFlags = (
  folder: ImapFolder,
  state: {
    answered: boolean;
    deleted: boolean;
    flagged: boolean;
    isRead: boolean;
  }
) => [
  ...(state.answered ? ["\\Answered"] : []),
  ...(state.deleted ? ["\\Deleted"] : []),
  ...(state.flagged ? ["\\Flagged"] : []),
  ...(state.isRead ? ["\\Seen"] : []),
  ...(folder === "Drafts" ? ["\\Draft"] : []),
];

export const selectImapSnapshot = async (
  tx: DatabaseTransaction,
  actor: ImapMailboxActor,
  folder: ImapFolder
) => {
  const [state] = await tx
    .select({
      nextUid: managedImapFolder.nextUid,
      revision: mailbox.contentRevision,
      uidValidity: managedImapFolder.uidValidity,
    })
    .from(managedImapFolder)
    .innerJoin(mailbox, eq(mailbox.id, managedImapFolder.mailboxId))
    .where(
      and(
        eq(managedImapFolder.mailboxId, actor.mailboxId),
        eq(managedImapFolder.name, folder)
      )
    );
  if (state === undefined) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: "Folder is unavailable.",
    });
  }
  const records = await tx
    .select({
      answered: managedImapEntry.answered,
      deleted: managedImapEntry.deleted,
      flagged: managedImapEntry.flagged,
      internalDate: managedMailMessage.createdAt,
      isRead: managedMailMessage.isRead,
      size: managedMailMessage.rawSizeBytes,
      uid: managedImapEntry.uid,
    })
    .from(managedImapEntry)
    .innerJoin(managedMailMessage, imapEntryMessageJoin)
    .where(imapFolderCondition(actor.mailboxId, folder))
    .orderBy(asc(managedImapEntry.uid))
    .limit(maxFolderMessages + 1);
  if (records.length > maxFolderMessages) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: "Folder exceeds the current IMAP size limit.",
    });
  }
  const permanentFlags = actor.canWrite
    ? ["\\Seen", "\\Answered", "\\Flagged"]
    : [];
  if (actor.canWrite && folder !== "Trash") {
    permanentFlags.push("\\Deleted");
  }
  return {
    messages: records.map((record) => ({
      flags: imapMessageFlags(folder, record),
      internalDate: record.internalDate.toISOString(),
      size: folder === "Drafts" ? null : record.size,
      uid: record.uid,
    })),
    permanentFlags,
    readOnly: !actor.canWrite,
    revision: String(state.revision),
    uidNext: state.nextUid,
    uidValidity: state.uidValidity,
  };
};

export const readImapSnapshot = async (
  actor: ImapMailboxActor,
  folder: ImapFolder
) => {
  assertImapFolderAccess(actor, folder);
  await prepareImapMailbox(actor.mailboxId);
  return await db.transaction(
    async (tx) => await selectImapSnapshot(tx, actor, folder),
    { accessMode: "read only", isolationLevel: "repeatable read" }
  );
};
