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
import { and, asc, count, eq, gt, inArray, sql } from "drizzle-orm";

import { getRawMailObjectReference } from "../messages/raw-object";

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
  canDeletePermanently: boolean;
  canWrite: boolean;
  mailboxId: string;
  userId: string;
};

export const maxImapMessageBytes = 10 * 1024 * 1024;
const snapshotPageSize = 2048;

type SnapshotCursor = {
  afterUid: number;
  revision: string;
};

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

export const readImapFolderStatus = async (
  actor: ImapMailboxActor,
  folder: ImapFolder
) => {
  assertImapFolderAccess(actor, folder);
  await prepareImapMailbox(actor.mailboxId);
  const [status] = await db
    .select({
      messages: count(managedMailMessage.id),
      uidNext: managedImapFolder.nextUid,
      uidValidity: managedImapFolder.uidValidity,
      unseen:
        sql<number>`count(*) filter (where not ${managedMailMessage.isRead})`.mapWith(
          Number
        ),
    })
    .from(managedImapFolder)
    .leftJoin(
      managedImapEntry,
      and(
        eq(managedImapEntry.mailboxId, managedImapFolder.mailboxId),
        eq(managedImapEntry.folder, managedImapFolder.name)
      )
    )
    .leftJoin(managedMailMessage, imapEntryMessageJoin)
    .where(
      and(
        eq(managedImapFolder.mailboxId, actor.mailboxId),
        eq(managedImapFolder.name, folder)
      )
    )
    .groupBy(managedImapFolder.nextUid, managedImapFolder.uidValidity);
  if (status === undefined) {
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: "Folder is unavailable.",
    });
  }
  return status;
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

const selectImapSnapshotPage = async (
  tx: DatabaseTransaction,
  actor: ImapMailboxActor,
  folder: ImapFolder,
  cursor?: SnapshotCursor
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
  const revision = String(state.revision);
  if (cursor !== undefined && cursor.revision !== revision) {
    throw new ORPCError("CONFLICT", {
      message: "The folder changed while it was being read.",
    });
  }
  const records = await tx
    .select({
      answered: managedImapEntry.answered,
      deleted: managedImapEntry.deleted,
      flagged: managedImapEntry.flagged,
      internalDate: managedMailMessage.createdAt,
      isRead: managedMailMessage.isRead,
      rawObjectBucket: managedMailMessage.rawObjectBucket,
      rawObjectKey: managedMailMessage.rawObjectKey,
      rawObjectProvider: managedMailMessage.rawObjectProvider,
      s3Bucket: managedMailMessage.s3Bucket,
      s3Key: managedMailMessage.s3Key,
      size: managedMailMessage.rawSizeBytes,
      uid: managedImapEntry.uid,
    })
    .from(managedImapEntry)
    .innerJoin(managedMailMessage, imapEntryMessageJoin)
    .where(
      and(
        imapFolderCondition(actor.mailboxId, folder),
        gt(managedImapEntry.uid, cursor?.afterUid ?? 0)
      )
    )
    .orderBy(asc(managedImapEntry.uid))
    .limit(snapshotPageSize + 1);
  const nextAfterUid =
    records.length > snapshotPageSize
      ? records[snapshotPageSize - 1].uid
      : undefined;
  if (nextAfterUid !== undefined) {
    records.pop();
  }
  const permanentFlags = actor.canWrite
    ? ["\\Seen", "\\Answered", "\\Flagged"]
    : [];
  if (actor.canWrite && (folder !== "Trash" || actor.canDeletePermanently)) {
    permanentFlags.push("\\Deleted");
  }
  return {
    messages: records.map((record) => ({
      flags: imapMessageFlags(folder, record),
      internalDate: record.internalDate.toISOString(),
      size:
        folder === "Drafts" || getRawMailObjectReference(record) === null
          ? null
          : record.size,
      uid: record.uid,
    })),
    nextAfterUid,
    permanentFlags,
    readOnly: !actor.canWrite,
    revision,
    uidNext: state.nextUid,
    uidValidity: state.uidValidity,
  };
};

export const readImapSnapshotPage = async (
  actor: ImapMailboxActor,
  folder: ImapFolder,
  cursor?: SnapshotCursor
) => {
  assertImapFolderAccess(actor, folder);
  if (cursor === undefined) {
    await prepareImapMailbox(actor.mailboxId);
  }
  return await db.transaction(
    async (tx) => await selectImapSnapshotPage(tx, actor, folder, cursor),
    { accessMode: "read only", isolationLevel: "repeatable read" }
  );
};
