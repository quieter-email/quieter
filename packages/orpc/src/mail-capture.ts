import { randomUUID } from "node:crypto";

import { db } from "@quieter/database/client";
import { retryIdempotentDatabaseQuery } from "@quieter/database/retry";
import {
  gmailCapturedMessage,
  gmailCaptureState,
  gmailMessageWork,
  gmailWatchState,
  managedMailMessage,
  mailbox,
  mailMessageImportance,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  getGmailCapturedSnapshot,
  getGmailCaptureMetadata,
  getGmailProfile,
  isGmailServiceError,
  listGmailMessageIds,
} from "@quieter/gmail";
import {
  analyzeMailMessage,
  boundMailCaptureContent,
  truncateMailCaptureText,
} from "@quieter/mail/capture";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import { MAILBOX_LABELS } from "@quieter/mail/messages";
import type { MailboxChange } from "@quieter/mail/updates";
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";

import {
  finishGmailCapturedBody,
  stageGmailCapturedBody,
} from "./gmail-captured-body";
import {
  ensureMailImportanceWork,
  gmailCaptureAllowsImportance,
} from "./mail-importance";
import { enqueueMailWebhooks } from "./mail-webhooks/enqueue";
import { deferBulkMailboxRefresh } from "./mail/bulk-mail-refresh";
import { appendMailboxChange, publishMailboxChange } from "./mailbox-changes";
import { assertAccessibleMailbox } from "./mailbox/service";
import { enqueueMcpNewMail } from "./mcp-events/enqueue";

type CaptureTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type CaptureBulkRefresh = "defer" | "history";
const LEASE_MS = 5 * 60 * 1000;

const lockCaptureLease = async (
  tx: CaptureTransaction,
  mailboxId: string,
  leaseId: string
) => {
  const [state] = await tx
    .select()
    .from(gmailCaptureState)
    .where(
      and(
        eq(gmailCaptureState.mailboxId, mailboxId),
        eq(gmailCaptureState.leaseId, leaseId),
        gt(gmailCaptureState.leaseExpiresAt, new Date())
      )
    )
    .for("update");
  if (state === undefined) {
    throw new Error("Mail capture lease expired.");
  }
};

const recordCaptureChange = async (
  tx: CaptureTransaction,
  mailboxId: string,
  changes: MailboxChange[],
  bulkRefresh?: CaptureBulkRefresh
) => {
  const [revision] = await tx
    .update(mailbox)
    .set({
      contentRevision: sql`${mailbox.contentRevision} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(mailbox.id, mailboxId))
    .returning({ value: mailbox.contentRevision });
  // Label history already emits a mailbox update when it is observed.
  if (bulkRefresh !== undefined) {
    await deferBulkMailboxRefresh(tx, mailboxId);
    return null;
  }
  return await appendMailboxChange(tx, {
    changes,
    contentRevision: revision.value,
    mailboxId,
  });
};

export const writeGmailCapturedMessage = async (input: {
  bulkRefresh?: CaptureBulkRefresh;
  mailboxId: string;
  notify?: boolean;
  newMail?: { leaseToken: string; receivedAt: Date };
  snapshot: CapturedMailSnapshot;
  source: typeof gmailCapturedMessage.$inferInsert.source;
  leaseId?: string;
}) => {
  if (input.snapshot.labelIds.includes(MAILBOX_LABELS.drafts)) {
    return;
  }
  const bounded = boundMailCaptureContent(input.snapshot);
  const snapshot: CapturedMailSnapshot = {
    ...input.snapshot,
    ...bounded,
    attachments: input.snapshot.attachments.slice(0, 128).map((attachment) => ({
      ...attachment,
      fileName: truncateMailCaptureText(attachment.fileName, 512),
      mimeType: truncateMailCaptureText(attachment.mimeType, 256),
    })),
    labelIds: input.snapshot.labelIds
      .slice(0, 512)
      .map((label) => truncateMailCaptureText(label, 256)),
    truncation: {
      attachments:
        input.snapshot.truncation.attachments ||
        input.snapshot.attachments.length > 128,
      bodyHtml:
        bounded.truncation.bodyHtml || input.snapshot.truncation.bodyHtml,
      bodyText:
        bounded.truncation.bodyText || input.snapshot.truncation.bodyText,
      headers: bounded.truncation.headers || input.snapshot.truncation.headers,
    },
  };
  const analysis = analyzeMailMessage(snapshot);
  analysis.truncated ||= Object.values(snapshot.truncation).some(Boolean);
  const staged =
    serverEnv.GMAIL_BODY_STORAGE_ENABLED === true
      ? await stageGmailCapturedBody(
          { mailboxId: input.mailboxId, messageId: snapshot.id },
          snapshot
        )
      : null;
  const content = staged?.columns ?? {
    bodyObject: null,
    bodySearchDocument: null,
    bodySearchText: null,
    snapshot,
  };
  const now = new Date();
  const update = await db.transaction(async (tx) => {
    if (input.leaseId) {
      await lockCaptureLease(tx, input.mailboxId, input.leaseId);
    }
    const accepted = await tx
      .insert(gmailCapturedMessage)
      .values({
        ...content,
        analysis,
        capturedAt: now,
        deletedAt: null,
        mailboxId: input.mailboxId,
        messageId: snapshot.id,
        providerRevision: snapshot.providerRevision,
        source: input.source,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        set: {
          analysis,
          bodyBackfillAfter: null,
          bodyObject: sql`excluded."bodyObject"`,
          bodySearchDocument: sql`excluded."bodySearchDocument"`,
          bodySearchText: sql`excluded."bodySearchText"`,
          deletedAt: null,
          providerRevision: snapshot.providerRevision,
          snapshot: sql`excluded.snapshot`,
          source: sql`case when excluded.source='search'
            or (${gmailCapturedMessage.source} in ('history','recovery') and excluded.source not in ('history','recovery'))
            then ${gmailCapturedMessage.source} else excluded.source end`,
          updatedAt: now,
        },
        setWhere: sql`${gmailCapturedMessage.providerRevision}::numeric < excluded."providerRevision"::numeric
          or (${gmailCapturedMessage.providerRevision}::numeric = excluded."providerRevision"::numeric
            and ${gmailCapturedMessage.deletedAt} is null
            and (
              case when ${gmailCapturedMessage.bodyObject} is null and excluded."bodyObject" is null
                then ${gmailCapturedMessage.snapshot} is distinct from excluded.snapshot
                else (${gmailCapturedMessage.snapshot} - array['bodyText','bodyHtml']) is distinct from (excluded.snapshot - array['bodyText','bodyHtml'])
                  or coalesce(${gmailCapturedMessage.bodySearchText}, ${gmailCapturedMessage.snapshot}->>'bodyText')
                    is distinct from coalesce(excluded."bodySearchText", excluded.snapshot->>'bodyText')
                  or gmail_capture_html_digest(${gmailCapturedMessage.snapshot}, ${gmailCapturedMessage.bodyObject})
                    is distinct from gmail_capture_html_digest(excluded.snapshot, excluded."bodyObject")
              end
              or (${gmailCapturedMessage.source} = 'search' and excluded.source <> 'search')
              or (${gmailCapturedMessage.source} not in ('history','recovery') and excluded.source in ('history','recovery'))
            ))`,
        target: [
          gmailCapturedMessage.mailboxId,
          gmailCapturedMessage.messageId,
        ],
      })
      .returning({
        allowImportance: gmailCaptureAllowsImportance,
      });
    // Search or history capture can persist this snapshot before arrival work runs.
    if (input.newMail) {
      const [arrival] = await tx
        .update(gmailMessageWork)
        .set({ newMailProcessedAt: now, updatedAt: now })
        .where(
          and(
            eq(gmailMessageWork.mailboxId, input.mailboxId),
            eq(gmailMessageWork.gmailMessageId, snapshot.id),
            eq(gmailMessageWork.leaseToken, input.newMail.leaseToken),
            gt(gmailMessageWork.leaseUntil, now),
            isNull(gmailMessageWork.newMailProcessedAt)
          )
        )
        .returning({ id: gmailMessageWork.id });
      if (arrival !== undefined) {
        await enqueueMcpNewMail(tx, {
          mailboxId: input.mailboxId,
          messageId: snapshot.id,
          receivedAt: input.newMail.receivedAt,
          threadId: snapshot.threadId,
        });
      }
    }
    if (
      input.source !== "search" &&
      accepted[0]?.allowImportance &&
      !snapshot.labelIds.includes("SENT")
    ) {
      await ensureMailImportanceWork(tx, {
        mailboxId: input.mailboxId,
        message: snapshot,
        messageId: snapshot.id,
        receivedAt: new Date(Number(snapshot.internalDate) || now.getTime()),
        threadId: snapshot.threadId,
      });
    }
    if (input.notify === true) {
      await enqueueMailWebhooks(tx, {
        mailboxId: input.mailboxId,
        messageId: snapshot.id,
        receivedAt: new Date(Number(snapshot.internalDate)),
      });
    }
    if (accepted.length === 0) {
      return null;
    }
    if (staged !== null) {
      await finishGmailCapturedBody(tx, staged);
    }
    return await recordCaptureChange(
      tx,
      input.mailboxId,
      [{ kind: "capture.changed", threadId: snapshot.threadId }],
      input.bulkRefresh
    );
  });
  await publishMailboxChange(update);
};

export const deleteGmailCapturedMessage = async (input: {
  mailboxId: string;
  messageId: string;
  providerRevision: string;
  leaseId?: string;
}) => {
  const now = new Date();
  const update = await db.transaction(async (tx) => {
    if (input.leaseId) {
      await lockCaptureLease(tx, input.mailboxId, input.leaseId);
    }
    const [previous] = await tx
      .select({
        threadId: sql<
          string | null
        >`${gmailCapturedMessage.snapshot}->>'threadId'`,
      })
      .from(gmailCapturedMessage)
      .where(
        and(
          eq(gmailCapturedMessage.mailboxId, input.mailboxId),
          eq(gmailCapturedMessage.messageId, input.messageId)
        )
      )
      .for("update");
    const accepted = await tx
      .insert(gmailCapturedMessage)
      .values({
        analysis: null,
        capturedAt: now,
        deletedAt: now,
        mailboxId: input.mailboxId,
        messageId: input.messageId,
        providerRevision: input.providerRevision,
        snapshot: null,
        source: "history",
        updatedAt: now,
      })
      .onConflictDoUpdate({
        set: {
          analysis: null,
          bodyBackfillAfter: null,
          bodyObject: null,
          bodySearchDocument: null,
          bodySearchText: null,
          deletedAt: now,
          providerRevision: input.providerRevision,
          snapshot: null,
          updatedAt: now,
        },
        setWhere: sql`${gmailCapturedMessage.providerRevision}::numeric < ${input.providerRevision}::numeric
          or (${gmailCapturedMessage.providerRevision} = ${input.providerRevision} and ${gmailCapturedMessage.deletedAt} is null)`,
        target: [
          gmailCapturedMessage.mailboxId,
          gmailCapturedMessage.messageId,
        ],
      })
      .returning({ messageId: gmailCapturedMessage.messageId });
    if (accepted.length) {
      await tx
        .update(mailMessageImportance)
        .set({
          leaseExpiresAt: null,
          leaseId: null,
          state: "cancelled",
          updatedAt: now,
        })
        .where(
          and(
            eq(mailMessageImportance.mailboxId, input.mailboxId),
            eq(mailMessageImportance.messageId, input.messageId)
          )
        );
      return await recordCaptureChange(tx, input.mailboxId, [
        {
          kind: "message.deleted",
          messageId: input.messageId,
          threadId: previous?.threadId ?? undefined,
        },
      ]);
    }
    return null;
  });
  await publishMailboxChange(update);
};

const checkpointCapture = async (
  mailboxId: string,
  leaseId: string,
  changes: Partial<typeof gmailCaptureState.$inferInsert>
) => {
  await db.transaction(async (tx) => {
    await lockCaptureLease(tx, mailboxId, leaseId);
    const now = new Date();
    await tx
      .update(gmailCaptureState)
      .set({
        ...changes,
        lastErrorAt: null,
        leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
        updatedAt: now,
      })
      .where(
        and(
          eq(gmailCaptureState.mailboxId, mailboxId),
          eq(gmailCaptureState.leaseId, leaseId)
        )
      );
  });
};

const captureMessage = async (input: {
  accessToken: string;
  mailboxId: string;
  messageId: string;
  providerRevision: string;
  source: typeof gmailCapturedMessage.$inferInsert.source;
  leaseId: string;
}) => {
  const [retained] = await retryIdempotentDatabaseQuery(
    async () =>
      await db
        .select({ messageId: gmailCapturedMessage.messageId })
        .from(gmailCapturedMessage)
        .where(
          and(
            eq(gmailCapturedMessage.mailboxId, input.mailboxId),
            eq(gmailCapturedMessage.messageId, input.messageId),
            input.source === "history" || input.source === "recovery"
              ? inArray(gmailCapturedMessage.source, ["history", "recovery"])
              : ne(gmailCapturedMessage.source, "search"),
            sql`${gmailCapturedMessage.providerRevision}::numeric >= ${input.providerRevision}::numeric`
          )
        )
        .limit(1)
  );
  if (retained !== undefined) {
    return;
  }
  try {
    const snapshot = await getGmailCapturedSnapshot(
      input.accessToken,
      input.messageId
    );
    await writeGmailCapturedMessage({ ...input, snapshot });
  } catch (error) {
    if (!isGmailServiceError(error) || error.status !== 404) {
      throw error;
    }
    await deleteGmailCapturedMessage(input);
  }
};

export const writeGmailCapturedMessageMetadata = async (input: {
  bulkRefresh?: CaptureBulkRefresh;
  mailboxId: string;
  messageId: string;
  providerRevision: string;
  labelIds: string[];
  leaseId?: string;
}) => {
  const labelIds = input.labelIds
    .slice(0, 512)
    .map((label) => label.slice(0, 256));
  const now = new Date();
  const update = await db.transaction(async (tx) => {
    if (input.leaseId) {
      await lockCaptureLease(tx, input.mailboxId, input.leaseId);
    }
    const accepted = await tx
      .update(gmailCapturedMessage)
      .set({
        providerRevision: input.providerRevision,
        snapshot: sql`jsonb_set(jsonb_set(${gmailCapturedMessage.snapshot}, '{labelIds}', ${JSON.stringify(labelIds)}::text::jsonb), '{providerRevision}', to_jsonb(${input.providerRevision}::text))`,
        updatedAt: now,
      })
      .where(
        and(
          eq(gmailCapturedMessage.mailboxId, input.mailboxId),
          eq(gmailCapturedMessage.messageId, input.messageId),
          isNull(gmailCapturedMessage.deletedAt),
          sql`${gmailCapturedMessage.snapshot} is not null`,
          sql`${gmailCapturedMessage.providerRevision}::numeric <= ${input.providerRevision}::numeric`,
          sql`(${gmailCapturedMessage.providerRevision} <> ${input.providerRevision} or ${gmailCapturedMessage.snapshot}->'labelIds' is distinct from ${JSON.stringify(labelIds)}::text::jsonb)`
        )
      )
      .returning({
        threadId: sql<
          string | null
        >`${gmailCapturedMessage.snapshot}->>'threadId'`,
      });
    if (accepted.length === 0) {
      return null;
    }
    return await recordCaptureChange(
      tx,
      input.mailboxId,
      [
        accepted[0].threadId
          ? { kind: "capture.changed", threadId: accepted[0].threadId }
          : { kind: "mailbox.reconcile" },
      ],
      input.bulkRefresh
    );
  });
  await publishMailboxChange(update);
};

const refreshRetainedMessage = async (input: {
  bulkRefresh?: CaptureBulkRefresh;
  accessToken: string;
  mailboxId: string;
  messageId: string;
  providerRevision?: string;
  leaseId?: string;
  signal?: AbortSignal;
}) => {
  input.signal?.throwIfAborted();
  const [retained] = await db
    .select({ revision: gmailCapturedMessage.providerRevision })
    .from(gmailCapturedMessage)
    .where(
      and(
        eq(gmailCapturedMessage.mailboxId, input.mailboxId),
        eq(gmailCapturedMessage.messageId, input.messageId),
        isNull(gmailCapturedMessage.deletedAt)
      )
    );
  if (
    retained === undefined ||
    (input.bulkRefresh === "history" &&
      input.providerRevision !== undefined &&
      BigInt(retained.revision) >= BigInt(input.providerRevision))
  ) {
    return;
  }
  try {
    const metadata = await getGmailCaptureMetadata(
      input.accessToken,
      input.messageId,
      input.signal
    );
    if (metadata.labelIds.includes(MAILBOX_LABELS.drafts)) {
      await deleteGmailCapturedMessage({
        ...input,
        providerRevision: metadata.providerRevision,
      });
      return;
    }
    await writeGmailCapturedMessageMetadata({ ...input, ...metadata });
  } catch (error) {
    if (!isGmailServiceError(error) || error.status !== 404) {
      throw error;
    }
    // A missing message carries no revision. Only the event/baseline or retained
    // revision is trustworthy, and an equal-revision tombstone must win.
    await deleteGmailCapturedMessage({
      ...input,
      providerRevision:
        BigInt(retained.revision) >
        BigInt(input.providerRevision ?? retained.revision)
          ? retained.revision
          : (input.providerRevision ?? retained.revision),
    });
  }
};

export const getUncapturedGmailMessageIds = async (
  mailboxId: string,
  messageIds: string[]
) => {
  if (messageIds.length === 0) {
    return [];
  }
  const retained = await db
    .select({ id: gmailCapturedMessage.messageId })
    .from(gmailCapturedMessage)
    .where(
      and(
        eq(gmailCapturedMessage.mailboxId, mailboxId),
        inArray(gmailCapturedMessage.messageId, messageIds),
        isNull(gmailCapturedMessage.deletedAt)
      )
    );
  const retainedIds = new Set(retained.map(({ id }) => id));
  return messageIds.filter((id) => !retainedIds.has(id));
};

export const refreshGmailCapturedMessageMetadata = async (input: {
  bulkRefresh?: CaptureBulkRefresh;
  accessToken: string;
  mailboxId: string;
  messageIds: string[];
  signal?: AbortSignal;
}) => {
  input.signal?.throwIfAborted();
  if (input.messageIds.length === 0) {
    return;
  }
  const retained = await db
    .select({ messageId: gmailCapturedMessage.messageId })
    .from(gmailCapturedMessage)
    .where(
      and(
        eq(gmailCapturedMessage.mailboxId, input.mailboxId),
        inArray(gmailCapturedMessage.messageId, input.messageIds),
        isNull(gmailCapturedMessage.deletedAt)
      )
    );
  for (let offset = 0; offset < retained.length; offset += 10) {
    input.signal?.throwIfAborted();
    await Promise.all(
      retained.slice(offset, offset + 10).map(async ({ messageId }) => {
        await refreshRetainedMessage({ ...input, messageId });
      })
    );
  }
};

export const processGmailMailCapture = async (input: {
  accessToken: string;
  mailboxId: string;
  maxSteps?: number;
}): Promise<{ busy: boolean; needsContinuation: boolean }> => {
  const { accessToken, mailboxId } = input;
  const now = new Date();
  await db
    .insert(gmailCaptureState)
    .values({ createdAt: now, mailboxId, updatedAt: now })
    .onConflictDoNothing();
  const leaseId = randomUUID();
  const [claimed] = await db
    .update(gmailCaptureState)
    .set({
      leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
      leaseId,
      updatedAt: now,
    })
    .where(
      and(
        eq(gmailCaptureState.mailboxId, mailboxId),
        or(
          isNull(gmailCaptureState.leaseExpiresAt),
          lt(gmailCaptureState.leaseExpiresAt, now)
        )
      )
    )
    .returning();
  if (claimed === undefined) {
    return { busy: true, needsContinuation: true };
  }
  try {
    const deadline = Date.now() + 45_000;
    const maxSteps = Math.max(1, Math.min(200, input.maxSteps ?? 150));
    for (let step = 0; step < maxSteps && Date.now() < deadline; step += 1) {
      const [state] = await db
        .select()
        .from(gmailCaptureState)
        .where(
          and(
            eq(gmailCaptureState.mailboxId, mailboxId),
            eq(gmailCaptureState.leaseId, leaseId)
          )
        );
      if (state === undefined) {
        throw new Error("Mail capture state disappeared.");
      }
      if (!state.historyId) {
        const profile = await getGmailProfile(accessToken);
        if (!profile.historyId || !/^\d+$/u.test(profile.historyId)) {
          throw new Error("Mailbox has no reliable capture baseline.");
        }
        await checkpointCapture(mailboxId, leaseId, {
          historyId: profile.historyId,
        });
        continue;
      }
      if (state.phase === "pending") {
        const page = await listGmailMessageIds(accessToken, {
          includeSpamTrash: true,
          maxResults: 100,
          query: "-in:drafts",
        });
        await checkpointCapture(mailboxId, leaseId, {
          bootstrapMessageIds: page.messageIds.slice(0, 100),
          bootstrapOffset: 0,
          phase: "bootstrap",
        });
        continue;
      }
      if (state.phase === "bootstrap") {
        const messageId = state.bootstrapMessageIds?.[state.bootstrapOffset];
        if (messageId) {
          await captureMessage({
            accessToken,
            leaseId,
            mailboxId,
            messageId,
            providerRevision: state.historyId,
            source: "bootstrap",
          });
          await checkpointCapture(mailboxId, leaseId, {
            bootstrapOffset: state.bootstrapOffset + 1,
          });
        } else {
          await checkpointCapture(mailboxId, leaseId, {
            bootstrapCompletedAt: new Date(),
            phase: "history",
          });
        }
        continue;
      }
      if (state.phase === "history") {
        const page = state.pendingHistoryPage;
        if (page === null) {
          return { busy: false, needsContinuation: false };
        }
        const change = page.changes[state.historyChangeOffset];
        if (change !== undefined) {
          const args = { ...change, accessToken, leaseId, mailboxId };
          if (change.kind === "deleted") {
            await deleteGmailCapturedMessage(args);
          } else if (change.kind === "labels") {
            await refreshRetainedMessage({ ...args, bulkRefresh: "history" });
          } else {
            await captureMessage({ ...args, source: "history" });
          }
          await checkpointCapture(mailboxId, leaseId, {
            historyChangeOffset: state.historyChangeOffset + 1,
          });
          continue;
        }
        await checkpointCapture(mailboxId, leaseId, {
          historyChangeOffset: 0,
          historyId: page.nextPageToken ? state.historyId : page.historyId,
          historyPageToken: page.nextPageToken,
          pendingHistoryPage: null,
        });
        if (!page.nextPageToken) {
          return { busy: false, needsContinuation: false };
        }
        continue;
      }
      if (state.phase === "recovery") {
        const after = state.recoveryAfter ?? state.createdAt;
        const before = state.recoveryBefore ?? new Date();
        const page =
          state.pendingRecoveryPage ??
          (await listGmailMessageIds(accessToken, {
            includeSpamTrash: true,
            maxResults: 100,
            pageToken: state.recoveryPageToken ?? undefined,
            query: `-in:drafts after:${Math.floor(after.getTime() / 1000)} before:${Math.ceil(before.getTime() / 1000)}`,
          }));
        if (state.pendingRecoveryPage === null) {
          await checkpointCapture(mailboxId, leaseId, {
            pendingRecoveryPage: {
              messageIds: page.messageIds,
              nextPageToken: page.nextPageToken ?? null,
            },
          });
          continue;
        }
        const messageId = page.messageIds[state.recoveryOffset];
        if (messageId) {
          await captureMessage({
            accessToken,
            leaseId,
            mailboxId,
            messageId,
            providerRevision: state.historyId,
            source: "recovery",
          });
          await checkpointCapture(mailboxId, leaseId, {
            recoveryOffset: state.recoveryOffset + 1,
          });
        } else {
          await checkpointCapture(mailboxId, leaseId, {
            pendingRecoveryPage: null,
            phase: page.nextPageToken ? "recovery" : "reconcile",
            reconcileAfterMessageId: null,
            recoveryOffset: 0,
            recoveryPageToken: page.nextPageToken ?? null,
          });
        }
        continue;
      }
      const [retained] = await db
        .select({ messageId: gmailCapturedMessage.messageId })
        .from(gmailCapturedMessage)
        .where(
          and(
            eq(gmailCapturedMessage.mailboxId, mailboxId),
            isNull(gmailCapturedMessage.deletedAt),
            state.reconcileAfterMessageId
              ? gt(
                  gmailCapturedMessage.messageId,
                  state.reconcileAfterMessageId
                )
              : undefined
          )
        )
        .orderBy(asc(gmailCapturedMessage.messageId))
        .limit(1);
      if (retained === undefined) {
        await checkpointCapture(mailboxId, leaseId, {
          phase: "history",
          reconcileAfterMessageId: null,
          recoveryAfter: null,
          recoveryBefore: null,
        });
      } else {
        await refreshRetainedMessage({
          accessToken,
          leaseId,
          mailboxId,
          messageId: retained.messageId,
          providerRevision: state.historyId,
        });
        await checkpointCapture(mailboxId, leaseId, {
          reconcileAfterMessageId: retained.messageId,
        });
      }
    }
    return { busy: false, needsContinuation: true };
  } catch (error) {
    await db
      .update(gmailCaptureState)
      .set({ lastErrorAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(gmailCaptureState.mailboxId, mailboxId),
          eq(gmailCaptureState.leaseId, leaseId)
        )
      );
    throw error;
  } finally {
    await db
      .update(gmailCaptureState)
      .set({ leaseExpiresAt: null, leaseId: null, updatedAt: new Date() })
      .where(
        and(
          eq(gmailCaptureState.mailboxId, mailboxId),
          eq(gmailCaptureState.leaseId, leaseId)
        )
      );
  }
};

export const getMailCaptureStatus = async (input: {
  includeRetainedMessages?: boolean;
  mailboxId: string;
  userId: string;
}) => {
  const selected = await assertAccessibleMailbox(input);
  const includeCount = input.includeRetainedMessages !== false;
  if (selected.provider === "managed") {
    const [retained] = includeCount
      ? await db
          .select({ count: count() })
          .from(managedMailMessage)
          .where(eq(managedMailMessage.mailboxId, input.mailboxId))
      : [];
    return {
      bootstrapCompletedAt: null,
      coverageGapAt: null,
      lastCapturedAt: null,
      retainedMessages: includeCount ? (retained?.count ?? 0) : null,
      state: "current" as const,
      watchRenewalDelayed: false,
    };
  }
  const [statusRow] = await db
    .select({
      state: gmailCaptureState,
      watch: {
        createdAt: gmailWatchState.createdAt,
        historyErrorAt: gmailWatchState.lastErrorAt,
        lastReconciledAt: gmailWatchState.lastReconciledAt,
        recoveryAfter: gmailWatchState.recoveryAfter,
        renewRetryAt: gmailWatchState.watchRetryAt,
      },
    })
    .from(mailbox)
    .leftJoin(gmailCaptureState, eq(gmailCaptureState.mailboxId, mailbox.id))
    .leftJoin(gmailWatchState, eq(gmailWatchState.mailboxId, mailbox.id))
    .where(eq(mailbox.id, input.mailboxId));
  const [retained] = includeCount
    ? await db
        .select({ count: count() })
        .from(gmailCapturedMessage)
        .where(
          and(
            eq(gmailCapturedMessage.mailboxId, input.mailboxId),
            isNull(gmailCapturedMessage.deletedAt)
          )
        )
    : [];
  const { state, watch } = statusRow ?? {};
  const replayPending =
    state !== null &&
    state !== undefined &&
    (state.lastCapturedAt === null ||
      state.pendingHistoryPage !== null ||
      state.historyPageToken !== null);
  const phaseStatus = {
    bootstrap: "importing",
    history: replayPending ? "syncing" : "current",
    pending: "pending",
    reconcile: "recovering",
    recovery: "recovering",
  } as const;
  const lastReconciledAt = watch?.lastReconciledAt ?? watch?.createdAt;
  // Regular reconciliation runs every two hours with up to ten minutes of jitter.
  const historyDelayed =
    lastReconciledAt !== undefined &&
    Date.now() - lastReconciledAt.getTime() > 3 * 60 * 60_000;
  let status: (typeof phaseStatus)[keyof typeof phaseStatus] | "retrying" =
    phaseStatus[state?.phase ?? "pending"];
  if (state?.lastErrorAt || watch?.historyErrorAt || historyDelayed) {
    status = "retrying";
  } else if (watch?.recoveryAfter) {
    status = "recovering";
  }
  return {
    bootstrapCompletedAt: state?.bootstrapCompletedAt ?? null,
    coverageGapAt: state?.coverageGapAt ?? null,
    lastCapturedAt: state?.lastCapturedAt ?? null,
    retainedMessages: includeCount ? (retained?.count ?? 0) : null,
    state: status,
    watchRenewalDelayed: Boolean(watch?.renewRetryAt),
  };
};
