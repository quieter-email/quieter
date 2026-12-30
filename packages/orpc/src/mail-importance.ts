import { createHash, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { AiUsageReport } from "@quieter/ai/chat-usage";
import type { AutomationMailMessage } from "@quieter/ai/classify-gmail-message";
import { isAiCreditAdmissionBusy } from "@quieter/ai/errors";
import { classifyMailImportance } from "@quieter/ai/mail-importance";
import { resolveBackgroundModel } from "@quieter/ai/model-config";
import { reportAiUsage } from "@quieter/billing";
import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import type {
  DatabaseExecutor,
  DatabaseTransaction,
} from "@quieter/database/client";
import {
  gmailCapturedMessage,
  gmailWatchState,
  mailbox,
  mailMessageImportance,
  mailImportanceAttempt,
  managedMailMessage,
  organization,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { getGmailUnsubscribeFields } from "@quieter/gmail";
import { hasAuthenticatedFrom } from "@quieter/mail/authentication-results";
import { readCapturedLabelIds } from "@quieter/mail/capture";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import { mailCategorySchema } from "@quieter/mail/data-plane";
import type {
  MailMutationResult,
  MailMutationTarget,
  MailThreadSummary,
} from "@quieter/mail/data-plane";
import {
  isMessageInMailbox,
  getMailConversationFolder,
} from "@quieter/mail/messages";
import type {
  ListMessagesPageResult,
  MessageListItem,
} from "@quieter/mail/messages";
import { parseAbsoluteDate, parseRelativeDate } from "@quieter/mail/search";
import type { MailSearchExpression } from "@quieter/mail/search-expression";
import { parseMailSearchExpression } from "@quieter/mail/search-expression";
import { getSenderAvatarUrls } from "@quieter/mail/sender-avatar";
import { reportError } from "@quieter/observability";
import type { SQL, SQLWrapper } from "drizzle-orm";
import {
  and,
  asc,
  desc,
  lt,
  eq,
  ilike,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  gt,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import {
  buildMailMemoryQuery,
  learnAiMemoryFromMailAction,
  loadAiAgentContext,
  serializeAiAgentContext,
} from "./ai-memory";
import { getMailboxMemoryActor } from "./ai-memory-capture";
import {
  gmailCapturedBodyText,
  gmailCapturedSearchDocument,
  hydrateGmailCapturedSnapshot,
} from "./gmail-captured-body";
import { getMailAutomationAiBudgetStatus } from "./mail-automation/ai-budget";
import { enqueueMailDispatch } from "./mail-dispatch";
import type { BulkMailTarget } from "./mail/bulk-job-provider-model";
import { deferBulkMailboxRefresh } from "./mail/bulk-mail-refresh";
import { appendMailboxChange, publishMailboxChange } from "./mailbox-changes";
import {
  mailImportanceWorkEligible,
  mailImportanceWorkReadyAt,
} from "./mailbox/automation-readiness";
import { mailboxAutomationFilter } from "./mailbox/automation-scope";
import type { MailboxAutomationScope } from "./mailbox/automation-scope";
import {
  isMailboxImportanceEnabled,
  mailboxAllowsImportance,
} from "./mailbox/importance-preference";
import { assertAccessibleMailbox } from "./mailbox/service";

const CLASSIFIER_VERSION = "1";

const gmailCapturedLabelIds = (snapshot: SQLWrapper) => sql`(case
  when jsonb_typeof(${snapshot}->'labelIds') = 'string'
    and pg_input_is_valid(${snapshot}->>'labelIds', 'jsonb')
  then (${snapshot}->>'labelIds')::jsonb
  else ${snapshot}->'labelIds'
end)`;

const importanceMessage = (
  message: AutomationMailMessage | CapturedMailSnapshot
): AutomationMailMessage &
  Partial<Pick<CapturedMailSnapshot, "headers">> &
  Pick<
    MessageListItem,
    | "unsubscribeKey"
    | "unsubscribeMailto"
    | "unsubscribeOneClick"
    | "unsubscribeUrl"
  > => {
  if (!("providerRevision" in message)) {
    return message;
  }
  const header = new Map(
    message.headers.map((item) => [item.name.toLowerCase(), item.value])
  );
  return {
    ...message,
    cc: header.get("cc"),
    from: header.get("from"),
    snippet: (message.bodyText ?? "").slice(0, 2000),
    subject: header.get("subject"),
    to: header.get("to"),
    ...getGmailUnsubscribeFields(message.headers),
  };
};

type ImportanceSource = {
  mailboxId: string;
  messageId: string;
  threadId: string;
  receivedAt: Date;
  message: AutomationMailMessage | CapturedMailSnapshot;
};

const importanceWorkValues = (input: ImportanceSource) => {
  const message = importanceMessage(input.message);
  const contentHash = createHash("sha256")
    .update(
      JSON.stringify({
        attachments:
          message.attachments?.map(({ fileName, mimeType }) => ({
            fileName,
            mimeType,
          })) ?? [],
        bodyHtml: message.bodyHtml ?? null,
        bodyText: message.bodyText ?? null,
        cc: message.cc ?? null,
        from: message.from ?? null,
        snippet: message.snippet ?? null,
        subject: message.subject ?? null,
        to: message.to ?? null,
      })
    )
    .digest("hex");
  const now = new Date();
  return {
    classifierVersion: CLASSIFIER_VERSION,
    contentHash,
    createdAt: now,
    mailboxId: input.mailboxId,
    messageId: input.messageId,
    nextAttemptAt: now,
    receivedAt: input.receivedAt,
    state: "pending",
    threadId: input.threadId,
    updatedAt: now,
  } satisfies typeof mailMessageImportance.$inferInsert;
};

export const ensureMailImportanceWork = async (
  database: DatabaseExecutor,
  input: ImportanceSource
) => {
  if (
    serverEnv.QUIETER_SELF_HOSTED === true ||
    !(await isMailboxImportanceEnabled(database, input.mailboxId))
  ) {
    return false;
  }
  const values = importanceWorkValues(input);
  const { contentHash, updatedAt: now } = values;
  await database
    .insert(mailMessageImportance)
    .values(values)
    .onConflictDoUpdate({
      set: {
        aiImportant: null,
        attemptCount: 0,
        classifierVersion: CLASSIFIER_VERSION,
        contentHash,
        lastError: null,
        leaseExpiresAt: null,
        leaseId: null,
        nextAttemptAt: now,
        receivedAt: input.receivedAt,
        state: "pending",
        threadId: input.threadId,
        updatedAt: now,
      },
      setWhere: sql`${mailMessageImportance.contentHash} <> ${contentHash} or ${mailMessageImportance.classifierVersion} <> ${CLASSIFIER_VERSION} or ${mailMessageImportance.state} = 'cancelled'`,
      target: [
        mailMessageImportance.mailboxId,
        mailMessageImportance.messageId,
      ],
    });
  return true;
};

const loadImportanceSources = async (
  database: DatabaseExecutor,
  mailboxId: string,
  messageIds?: string[],
  threadIds?: string[]
): Promise<
  {
    message: ReturnType<typeof importanceMessage> & { threadId: string };
    incoming: boolean;
    eligible: boolean;
    receivedAt: Date;
    captured?: Pick<
      typeof gmailCapturedMessage.$inferSelect,
      "bodyObject" | "mailboxId" | "messageId" | "snapshot"
    >;
  }[]
> => {
  const [gmail, managed] = await Promise.all([
    database
      .select({
        bodyObject: gmailCapturedMessage.bodyObject,
        mailboxId: gmailCapturedMessage.mailboxId,
        messageId: gmailCapturedMessage.messageId,
        snapshot: gmailCapturedMessage.snapshot,
        snippet: sql<string | null>`left(${gmailCapturedBodyText}, 2000)`,
      })
      .from(gmailCapturedMessage)
      .where(
        and(
          eq(gmailCapturedMessage.mailboxId, mailboxId),
          isNull(gmailCapturedMessage.deletedAt),
          messageIds
            ? inArray(gmailCapturedMessage.messageId, messageIds)
            : undefined,
          threadIds
            ? inArray(
                sql<string>`${gmailCapturedMessage.snapshot}->>'threadId'`,
                threadIds
              )
            : undefined
        )
      ),
    database
      .select()
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, mailboxId),
          messageIds ? inArray(managedMailMessage.id, messageIds) : undefined,
          threadIds
            ? inArray(managedMailMessage.threadId, threadIds)
            : undefined
        )
      ),
  ]);
  return [
    ...gmail.flatMap(({ snippet, ...captured }) => {
      const { snapshot } = captured;
      if (!snapshot) {
        return [];
      }
      const labelIds = readCapturedLabelIds(snapshot.labelIds);
      const normalizedSnapshot = { ...snapshot, labelIds };
      return [
        {
          captured: { ...captured, snapshot: normalizedSnapshot },
          eligible: !labelIds.some((label) =>
            ["SENT", "DRAFT", "SPAM", "TRASH"].includes(label)
          ),
          incoming: !labelIds.includes("SENT") && !labelIds.includes("DRAFT"),
          message: {
            ...importanceMessage({
              ...normalizedSnapshot,
              bodyHtml: null,
              bodyText: snippet,
            }),
            threadId: snapshot.threadId,
          },
          receivedAt: new Date(Number(snapshot.internalDate) || Date.now()),
        },
      ];
    }),
    ...managed.map((message) => {
      let stateLabel = message.mailboxState.toUpperCase();
      if (message.mailboxState === "active") {
        stateLabel = message.direction === "inbound" ? "INBOX" : "SENT";
      } else if (message.mailboxState === "draft") {
        stateLabel = "DRAFT";
      }
      return {
        eligible:
          message.direction === "inbound" &&
          ["active", "done"].includes(message.mailboxState),
        incoming:
          message.direction === "inbound" && message.mailboxState !== "draft",
        message: {
          ...message,
          labelIds: [stateLabel, ...(message.isRead ? [] : ["UNREAD"])],
        },
        receivedAt: message.sentAt,
      };
    }),
  ];
};

export const hydrateMailImportance = async <T extends MessageListItem>(
  mailboxId: string,
  messages: T[]
): Promise<
  (T & Pick<MessageListItem, "isImportant" | "threadIsImportant">)[]
> => {
  if (messages.length === 0) {
    return messages;
  }
  const threadIds = [...new Set(messages.map((message) => message.threadId))];
  const rows = await db
    .select({
      aiImportant: mailMessageImportance.aiImportant,
      manualImportant: mailMessageImportance.manualImportant,
      messageId: mailMessageImportance.messageId,
      threadId: mailMessageImportance.threadId,
    })
    .from(mailMessageImportance)
    .where(
      and(
        eq(mailMessageImportance.mailboxId, mailboxId),
        inArray(mailMessageImportance.threadId, threadIds)
      )
    );
  if (rows.length === 0) {
    return messages.map((message) => ({
      ...message,
      isImportant: false,
      threadIsImportant: false,
    }));
  }
  const messageIds = rows.map((row) => row.messageId);
  const [gmail, managed] = await Promise.all([
    db
      .select({
        id: gmailCapturedMessage.messageId,
      })
      .from(gmailCapturedMessage)
      .where(
        and(
          eq(gmailCapturedMessage.mailboxId, mailboxId),
          isNull(gmailCapturedMessage.deletedAt),
          sql`not (${gmailCapturedLabelIds(gmailCapturedMessage.snapshot)} ?| array['SENT','DRAFT','SPAM','TRASH'])`,
          inArray(gmailCapturedMessage.messageId, messageIds)
        )
      ),
    db
      .select({ id: managedMailMessage.id })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, mailboxId),
          inArray(managedMailMessage.id, messageIds),
          eq(managedMailMessage.direction, "inbound"),
          inArray(managedMailMessage.mailboxState, ["active", "done"])
        )
      ),
  ]);
  const eligible = new Set([...gmail, ...managed].map(({ id }) => id));
  const byId = new Map(
    rows.map((row) => [
      row.messageId,
      row.manualImportant ?? row.aiImportant ?? false,
    ])
  );
  const importantThreads = new Set(
    rows
      .filter(
        (row) =>
          eligible.has(row.messageId) &&
          (row.manualImportant ?? row.aiImportant ?? false)
      )
      .map((row) => row.threadId)
  );
  return messages.map((message) => ({
    ...message,
    isImportant: eligible.has(message.id) && (byId.get(message.id) ?? false),
    threadIsImportant: importantThreads.has(message.threadId),
  }));
};

const writeManualMailImportance = async (
  tx: DatabaseTransaction,
  input: {
    actorUserId: string;
    cutoffAt?: Date;
    important: boolean;
    mailboxId: string;
    sources: Awaited<ReturnType<typeof loadImportanceSources>>;
  }
) => {
  const { mailboxId, sources } = input;
  const applied = and(
    eq(mailMessageImportance.mailboxId, mailboxId),
    inArray(
      mailMessageImportance.messageId,
      sources.map(({ message }) => message.id)
    )
  );
  const recorded = await tx
    .select({ messageId: mailMessageImportance.messageId })
    .from(mailMessageImportance)
    .where(applied);
  const existing = new Set(recorded.map(({ messageId }) => messageId));
  const missing: ReturnType<typeof importanceWorkValues>[] = [];
  for (const source of sources) {
    if (existing.has(source.message.id)) {
      continue;
    }
    const snapshot = source.captured
      ? await hydrateGmailCapturedSnapshot(source.captured)
      : null;
    missing.push(
      importanceWorkValues({
        mailboxId,
        message: snapshot ?? source.message,
        messageId: source.message.id,
        receivedAt: source.receivedAt,
        threadId: source.message.threadId,
      })
    );
  }
  if (missing.length > 0) {
    await tx
      .insert(mailMessageImportance)
      .values(missing)
      .onConflictDoNothing();
  }
  const now = new Date();
  const changed = await tx
    .update(mailMessageImportance)
    .set({
      manualActorUserId: input.actorUserId,
      manualImportant: input.important,
      manualUpdatedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        applied,
        input.cutoffAt === undefined
          ? undefined
          : and(
              sql`${mailMessageImportance.manualImportant} is distinct from ${input.important}`,
              or(
                isNull(mailMessageImportance.manualUpdatedAt),
                lt(mailMessageImportance.manualUpdatedAt, input.cutoffAt)
              )
            )
      )
    )
    .returning({ threadId: mailMessageImportance.threadId });
  if (changed.length === 0) {
    return { change: null, changed: 0, syncToken: undefined };
  }
  const [revision] = await tx
    .update(mailbox)
    .set({
      contentRevision: sql`${mailbox.contentRevision} + 1`,
      updatedAt: now,
    })
    .where(eq(mailbox.id, mailboxId))
    .returning({ value: mailbox.contentRevision });
  if (input.cutoffAt !== undefined) {
    await deferBulkMailboxRefresh(tx, mailboxId);
    return {
      change: null,
      changed: changed.length,
      syncToken: String(revision.value),
    };
  }
  const change = await appendMailboxChange(tx, {
    changes: [...new Set(changed.map(({ threadId }) => threadId))].map(
      (threadId) => ({ kind: "importance.changed", threadId })
    ),
    contentRevision: revision.value,
    mailboxId,
  });
  return { change, changed: changed.length, syncToken: String(revision.value) };
};

export const markBulkMailMessagesImportant = async (
  tx: DatabaseTransaction,
  input: {
    actorUserId: string;
    beforeWrite: (database: DatabaseExecutor) => Promise<void>;
    cutoffAt: Date;
    mailboxId: string;
    targets: BulkMailTarget[];
  }
) => {
  const targets = new Map(
    input.targets.map(({ id, threadId }) => [id, threadId])
  );
  const found = await loadImportanceSources(tx, input.mailboxId, [
    ...targets.keys(),
  ]);
  const sources = found
    .filter(
      (source) =>
        source.eligible &&
        targets.get(source.message.id) === source.message.threadId
    )
    .toSorted((left, right) => left.message.id.localeCompare(right.message.id));
  if (sources.length === 0) {
    return { change: null, changed: 0 };
  }
  await input.beforeWrite(tx);
  return await writeManualMailImportance(tx, {
    ...input,
    important: true,
    sources,
  });
};

export const setMailImportance = async (input: {
  actorUserId: string;
  mailboxId: string;
  targets: MailMutationTarget[];
  important: boolean;
}): Promise<MailMutationResult> => {
  const selected = await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: input.actorUserId,
  });
  if (!selected.capabilities.canSetImportance) {
    throw new ORPCError("FORBIDDEN", {
      message: "You cannot change importance in this mailbox.",
    });
  }
  const result = await db.transaction(async (tx) => {
    const sources = await loadImportanceSources(
      tx,
      input.mailboxId,
      undefined,
      input.targets.map((target) => target.threadId)
    );
    const byId = new Map(sources.map((source) => [source.message.id, source]));
    const targets: MailMutationResult["targets"] = [];
    const appliedIds = new Set<string>();
    for (const target of input.targets) {
      const targetIds = target.messageIds.length
        ? [...new Set(target.messageIds)]
        : sources
            .filter((source) => source.message.threadId === target.threadId)
            .map((source) => source.message.id);
      const applicableIds = targetIds.filter(
        (id) => byId.get(id)?.incoming === true
      );
      if (
        applicableIds.length === 0 ||
        !targetIds.every(
          (id) => byId.get(id)?.message.threadId === target.threadId
        )
      ) {
        targets.push({
          code: "permission_denied",
          message: "Message is no longer available in this thread.",
          status: "failed",
          threadId: target.threadId,
        });
        continue;
      }
      for (const id of applicableIds) {
        appliedIds.add(id);
      }
      targets.push({ status: "applied", threadId: target.threadId });
    }
    if (appliedIds.size === 0) {
      return { change: undefined, sources: [], syncToken: undefined, targets };
    }
    const appliedSources = sources
      .filter((source) => appliedIds.has(source.message.id))
      .toSorted((left, right) =>
        left.message.id.localeCompare(right.message.id)
      );
    const { change, syncToken } = await writeManualMailImportance(tx, {
      ...input,
      sources: appliedSources,
    });
    return {
      change,
      sources: appliedSources,
      syncToken,
      targets,
    };
  });
  await publishMailboxChange(result.change);
  const appliedThreadIds = result.targets
    .filter((target) => target.status === "applied")
    .map((target) => target.threadId);
  const summaries: MailThreadSummary[] = [];
  if (appliedThreadIds.length) {
    const sources = await loadImportanceSources(
      db,
      input.mailboxId,
      undefined,
      appliedThreadIds
    );
    const messages = await hydrateMailImportance(
      input.mailboxId,
      sources.map(({ message, receivedAt }) => ({
        from: message.from ?? undefined,
        id: message.id,
        labelIds: message.labelIds,
        receivedAt: receivedAt.toISOString(),
        snippet: message.snippet ?? undefined,
        subject: message.subject ?? undefined,
        threadId: message.threadId,
        to: message.to ?? undefined,
      }))
    );
    for (const threadId of appliedThreadIds) {
      const members = messages.filter(
        (message) => message.threadId === threadId
      );
      const messageSummaries = members.map((message) => ({
        categories: mailCategorySchema.options.filter((category) =>
          isMessageInMailbox(
            { ...message, threadIsImportant: message.isImportant },
            category
          )
        ),
        id: message.id,
        isImportant: message.isImportant,
        isUnread: message.labelIds?.includes("UNREAD") ?? false,
      }));
      summaries.push({
        attachmentCount: sources
          .filter((source) => source.message.threadId === threadId)
          .reduce(
            (count, source) =>
              count + (source.message.attachments?.length ?? 0),
            0
          ),
        categories: [
          ...new Set(messageSummaries.flatMap((message) => message.categories)),
        ],
        customLabelIds: [
          ...new Set(
            members.flatMap(
              (message) =>
                message.labelIds?.filter(
                  (label) =>
                    ![
                      "INBOX",
                      "SENT",
                      "DRAFT",
                      "UNREAD",
                      "SPAM",
                      "TRASH",
                    ].includes(label)
                ) ?? []
            )
          ),
        ],
        id: threadId,
        isImportant: members.some(
          (message) => message.threadIsImportant === true
        ),
        isUnread: messageSummaries.some((message) => message.isUnread),
        lastMessageAt: members.at(-1)?.receivedAt,
        messageCount: members.length,
        messageIds: members.map((message) => message.id),
        messages: messageSummaries,
        participants: [
          ...new Set(
            members.flatMap((message) => (message.from ? [message.from] : []))
          ),
        ],
        snippet: members.at(-1)?.snippet,
        subject: members.find((message) => message.subject)?.subject,
      });
    }
    try {
      await learnAiMemoryFromMailAction({
        action: input.important ? "mark_important" : "mark_not_important",
        mailboxId: input.mailboxId,
        messageIds: result.sources.map(({ message }) => message.id),
        targetCount: appliedThreadIds.length,
        userId: input.actorUserId,
      });
    } catch (error) {
      reportError(error, { operation: "mail-importance:learning" });
    }
  }
  return {
    confirmedThreadSummaries: summaries,
    syncToken: result.syncToken,
    targets: result.targets.map((target) => ({
      ...target,
      summary: summaries.find(
        (summary) =>
          summary.id === target.threadId && target.status === "applied"
      ),
    })),
  };
};

export const reportPendingMailImportanceUsage = async (
  mailboxId?: string,
  provider?: MailboxAutomationScope["provider"]
) => {
  const attempts = await db
    .select()
    .from(mailImportanceAttempt)
    .where(
      and(
        isNull(mailImportanceAttempt.usageReportedAt),
        isNotNull(mailImportanceAttempt.usage),
        mailboxAutomationFilter(mailImportanceAttempt.mailboxId, {
          mailboxId,
          provider,
        })
      )
    )
    .orderBy(
      sql`${mailImportanceAttempt.usageReportAttemptedAt} asc nulls first`,
      asc(mailImportanceAttempt.createdAt)
    )
    .limit(50);
  for (const attempt of attempts) {
    if (!attempt.usage) {
      continue;
    }
    try {
      await db
        .update(mailImportanceAttempt)
        .set({ usageReportAttemptedAt: new Date() })
        .where(eq(mailImportanceAttempt.id, attempt.id));
      await reportAiUsage({
        ...attempt.usage,
        costUsd: attempt.usage.costUsd,
        externalId: `importance:${attempt.id}`,
        mailboxId: attempt.mailboxId,
        model: attempt.model,
        promptTokensDetails: {
          cacheWriteTokens: attempt.usage.cacheWriteTokens,
          cachedTokens: attempt.usage.cachedTokens,
        },
        usageKind: "importance",
        userId: attempt.userId,
      });
      await db
        .update(mailImportanceAttempt)
        .set({ usageReportedAt: new Date() })
        .where(eq(mailImportanceAttempt.id, attempt.id));
    } catch (error) {
      reportError(error, { operation: "mail-importance:usage" });
    }
  }
};

export const gmailCaptureAllowsImportance = sql<boolean>`
  ${gmailCapturedMessage.source} <> 'search' and (
    ${gmailCapturedMessage.source} <> 'history' or not exists (
      select 1 from ${gmailWatchState} w
      where w."mailboxId" = ${gmailCapturedMessage}."mailboxId"
        and extract(epoch from w."liveSince") * 1000 >
          case when ${gmailCapturedMessage.snapshot}->>'internalDate' ~ '^[0-9]+$'
            then (${gmailCapturedMessage.snapshot}->>'internalDate')::numeric end
    )
  )`;

export const listMissingMailImportanceMailboxes = async (
  input: MailboxAutomationScope & { afterMailboxId?: string; limit?: number }
) =>
  await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        mailboxAutomationFilter(mailbox.id, input),
        mailboxAllowsImportance(mailbox.id),
        input.afterMailboxId === undefined
          ? undefined
          : gt(mailbox.id, input.afterMailboxId),
        sql`(
    exists (
      select 1 from ${gmailCapturedMessage}
      where ${gmailCapturedMessage.mailboxId} = ${mailbox.id}
        and ${gmailCapturedMessage.deletedAt} is null
        and ${gmailCaptureAllowsImportance}
        and not (${gmailCapturedLabelIds(gmailCapturedMessage.snapshot)} ?| array['SENT','DRAFT'])
        and not exists (
          select 1 from ${mailMessageImportance} i
          where i."mailboxId" = ${gmailCapturedMessage.mailboxId} and i."messageId" = ${gmailCapturedMessage.messageId}
        )
    )
    or exists (select 1 from ${managedMailMessage} m where m."mailboxId" = ${mailbox.id} and m.direction = 'inbound' and not exists (select 1 from ${mailMessageImportance} i where i."mailboxId" = m."mailboxId" and i."messageId" = m.id))
  )`
      )
    )
    .orderBy(asc(mailbox.id))
    .limit(Math.min(input.limit ?? 20, 50));

export const backfillMissingMailImportanceWork = async (
  input: MailboxAutomationScope & { limit?: number } = {}
) => {
  const limit = Math.min(input.limit ?? 4, 20);
  const boxes = await listMissingMailImportanceMailboxes(input);
  let created = 0;
  for (const box of boxes) {
    const gmail = await db
      .select({
        bodyObject: gmailCapturedMessage.bodyObject,
        mailboxId: gmailCapturedMessage.mailboxId,
        messageId: gmailCapturedMessage.messageId,
        snapshot: gmailCapturedMessage.snapshot,
      })
      .from(gmailCapturedMessage)
      .leftJoin(
        mailMessageImportance,
        and(
          eq(mailMessageImportance.mailboxId, gmailCapturedMessage.mailboxId),
          eq(mailMessageImportance.messageId, gmailCapturedMessage.messageId)
        )
      )
      .where(
        and(
          eq(gmailCapturedMessage.mailboxId, box.id),
          isNull(gmailCapturedMessage.deletedAt),
          gmailCaptureAllowsImportance,
          sql`not (${gmailCapturedLabelIds(gmailCapturedMessage.snapshot)} ?| array['SENT','DRAFT'])`,
          isNull(mailMessageImportance.messageId)
        )
      )
      .limit(limit);
    for (const source of gmail) {
      const snapshot = await hydrateGmailCapturedSnapshot(source);
      if (!snapshot) {
        continue;
      }
      const labelIds = readCapturedLabelIds(snapshot.labelIds);
      if (labelIds.some((label) => ["SENT", "DRAFT"].includes(label))) {
        continue;
      }
      const queued = await ensureMailImportanceWork(db, {
        mailboxId: box.id,
        message: { ...snapshot, labelIds },
        messageId: source.messageId,
        receivedAt: new Date(Number(snapshot.internalDate) || Date.now()),
        threadId: snapshot.threadId,
      });
      created += Number(queued);
    }
    const managed = await db
      .select({ source: managedMailMessage })
      .from(managedMailMessage)
      .leftJoin(
        mailMessageImportance,
        and(
          eq(mailMessageImportance.mailboxId, managedMailMessage.mailboxId),
          eq(mailMessageImportance.messageId, managedMailMessage.id)
        )
      )
      .where(
        and(
          eq(managedMailMessage.mailboxId, box.id),
          eq(managedMailMessage.direction, "inbound"),
          isNull(mailMessageImportance.messageId)
        )
      )
      .limit(limit);
    for (const { source } of managed) {
      const queued = await ensureMailImportanceWork(db, {
        mailboxId: box.id,
        message: source,
        messageId: source.id,
        receivedAt: source.sentAt,
        threadId: source.threadId,
      });
      created += Number(queued);
    }
  }
  return created;
};

export const readNextMailImportanceWake = async (
  scope: MailboxAutomationScope
) => {
  const [wake] = await db
    .select({
      dueAt: sql<
        number | null
      >`(extract(epoch from min(${mailImportanceWorkReadyAt})) * 1000)::double precision`,
    })
    .from(mailMessageImportance)
    .where(
      and(
        mailboxAutomationFilter(mailMessageImportance.mailboxId, scope),
        mailImportanceWorkEligible
      )
    );
  return wake?.dueAt ?? null;
};

export const resumeMailboxImportance = async (input: {
  mailboxId: string;
  mailboxLanes: boolean;
}): Promise<{ nextWakeAt: number | null }> => {
  const { mailboxId, mailboxLanes } = input;
  const created = await backfillMissingMailImportanceWork({
    limit: 12,
    mailboxId,
  });
  if (created > 0) {
    return { nextWakeAt: Date.now() + 1000 };
  }
  const nextWakeAt = await readNextMailImportanceWake({ mailboxId });
  if (nextWakeAt !== null) {
    const [box] = await db
      .select({ provider: mailbox.provider })
      .from(mailbox)
      .where(eq(mailbox.id, mailboxId))
      .limit(1);
    if (box !== undefined) {
      const dueAt = Math.ceil(nextWakeAt);
      await enqueueMailDispatch(
        db,
        mailboxLanes && box.provider === "gmail"
          ? { dueAt, kind: "gmail", mailboxId, tasks: ["importance"] }
          : {
              dueAt,
              kind: "maintenance",
              scopeKey: "global",
              task: "importance",
            }
      );
    }
  }
  return { nextWakeAt: null };
};

export const processPendingMailImportance = async (
  input: MailboxAutomationScope & { limit?: number; backfill?: boolean } = {}
) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return;
  }
  await reportPendingMailImportanceUsage(input.mailboxId, input.provider);
  if (input.backfill !== false) {
    await backfillMissingMailImportanceWork(input);
  }
  const limit = Math.min(input.limit ?? 4, 20);
  for (let index = 0; index < limit; index += 1) {
    const job = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(mailMessageImportance)
        .where(
          and(
            mailboxAutomationFilter(mailMessageImportance.mailboxId, input),
            mailImportanceWorkEligible,
            lte(mailMessageImportance.nextAttemptAt, new Date()),
            or(
              isNull(mailMessageImportance.leaseExpiresAt),
              lte(mailMessageImportance.leaseExpiresAt, new Date())
            )
          )
        )
        .orderBy(asc(mailMessageImportance.nextAttemptAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (row === undefined) {
        return null;
      }
      const leaseId = randomUUID();
      await tx
        .update(mailMessageImportance)
        .set({
          leaseExpiresAt: new Date(Date.now() + 120_000),
          leaseId,
          state: "processing",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(mailMessageImportance.mailboxId, row.mailboxId),
            eq(mailMessageImportance.messageId, row.messageId)
          )
        );
      return { ...row, leaseId };
    });
    if (!job) {
      break;
    }
    const claim = and(
      eq(mailMessageImportance.mailboxId, job.mailboxId),
      eq(mailMessageImportance.messageId, job.messageId),
      eq(mailMessageImportance.leaseId, job.leaseId),
      eq(mailMessageImportance.contentHash, job.contentHash),
      gt(mailMessageImportance.leaseExpiresAt, sql`now()`)
    );
    const releaseIfDisabled = async () => {
      if (await isMailboxImportanceEnabled(db, job.mailboxId)) {
        return false;
      }
      await db
        .update(mailMessageImportance)
        .set({ leaseExpiresAt: null, leaseId: null, state: job.state })
        .where(claim);
      return true;
    };
    let usage: AiUsageReport | undefined;
    let attemptId: string | undefined;
    try {
      const [source] = await loadImportanceSources(db, job.mailboxId, [
        job.messageId,
      ]);
      if (!source?.incoming) {
        await db
          .update(mailMessageImportance)
          .set({ leaseExpiresAt: null, leaseId: null, state: "cancelled" })
          .where(claim);
        continue;
      }
      const snapshot = source.captured
        ? await hydrateGmailCapturedSnapshot(source.captured)
        : null;
      if (snapshot) {
        source.message = {
          ...importanceMessage(snapshot),
          threadId: snapshot.threadId,
        };
      }
      const [owner] = await db
        .select({
          organizationId: organization.id,
          userId: organization.billingOwnerUserId,
        })
        .from(mailbox)
        .innerJoin(organization, eq(organization.id, mailbox.organizationId))
        .where(eq(mailbox.id, job.mailboxId));
      if (!owner?.userId) {
        throw new Error("Mailbox billing owner unavailable.");
      }
      const budget = await getMailAutomationAiBudgetStatus({
        organizationId: owner.organizationId,
        userId: owner.userId,
      });
      if (!budget.allowed) {
        await db
          .update(mailMessageImportance)
          .set({
            lastError: budget.reason,
            leaseExpiresAt: null,
            leaseId: null,
            nextAttemptAt: new Date(Date.now() + 300_000),
            state: "paused",
          })
          .where(claim);
        continue;
      }
      const memoryActor = await getMailboxMemoryActor({
        mailboxId: job.mailboxId,
      });
      if (await releaseIfDisabled()) {
        continue;
      }
      const context =
        memoryActor === null
          ? null
          : await loadAiAgentContext({
              agent: "mail_importance",
              mailboxId: job.mailboxId,
              query: buildMailMemoryQuery(source.message),
              semantic: { billingMailboxId: job.mailboxId },
              userId: memoryActor.userId,
            });
      const classificationId = randomUUID();
      const billing = await createMailboxAiBillingContext({
        externalId: `importance:${classificationId}`,
        mailboxId: job.mailboxId,
        usageKind: "importance",
        userId: owner.userId,
      });
      if (await releaseIfDisabled()) {
        continue;
      }
      attemptId = classificationId;
      await db.insert(mailImportanceAttempt).values({
        createdAt: new Date(),
        id: attemptId,
        mailboxId: job.mailboxId,
        messageId: job.messageId,
        model: resolveBackgroundModel(),
        organizationId: owner.organizationId,
        userId: owner.userId,
      });
      const decision = await classifyMailImportance({
        billing,
        context: context === null ? null : serializeAiAgentContext(context),
        message: source.message,
        onUsage: (report) => {
          usage = report;
        },
      });
      await db
        .update(mailImportanceAttempt)
        .set({ ...(usage ? { usage } : {}), completedAt: new Date() })
        .where(eq(mailImportanceAttempt.id, attemptId));
      const changed = await db.transaction(async (tx) => {
        const rows = await tx
          .update(mailMessageImportance)
          .set({
            aiImportant: decision.important,
            attemptCount: job.attemptCount + 1,
            lastError: null,
            leaseExpiresAt: null,
            leaseId: null,
            state: "completed",
            updatedAt: new Date(),
          })
          .where(claim)
          .returning({ id: mailMessageImportance.messageId });
        if (rows.length === 0) {
          return null;
        }
        const [revision] = await tx
          .update(mailbox)
          .set({
            contentRevision: sql`${mailbox.contentRevision} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(mailbox.id, job.mailboxId))
          .returning({ value: mailbox.contentRevision });
        return await appendMailboxChange(tx, {
          changes: [{ kind: "importance.changed", threadId: job.threadId }],
          contentRevision: revision.value,
          mailboxId: job.mailboxId,
        });
      });
      await publishMailboxChange(changed);
    } catch (error) {
      if (!isAiCreditAdmissionBusy(error)) {
        reportError(error, { operation: "mail-importance:classification" });
      }
      await db
        .update(mailMessageImportance)
        .set({
          attemptCount: job.attemptCount + 1,
          lastError: "Classification failed.",
          leaseExpiresAt: null,
          leaseId: null,
          nextAttemptAt: new Date(
            Date.now() +
              Math.min(3_600_000, 60_000 * 2 ** Math.min(job.attemptCount, 6))
          ),
          state: "error",
          updatedAt: new Date(),
        })
        .where(claim);
    } finally {
      if (attemptId) {
        await db
          .update(mailImportanceAttempt)
          .set({ ...(usage ? { usage } : {}), completedAt: new Date() })
          .where(eq(mailImportanceAttempt.id, attemptId));
      }
    }
  }
  await reportPendingMailImportanceUsage(input.mailboxId, input.provider);
};

export const parseCapturedImportanceSearch = (
  query: string | undefined
): MailSearchExpression | null => {
  try {
    return parseMailSearchExpression(query ?? "");
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new ORPCError("BAD_REQUEST", { message: error.message });
    }
    throw error;
  }
};

const capturedImportanceSearch = (expression: MailSearchExpression): SQL => {
  if (expression.type === "and" || expression.type === "or") {
    const left = capturedImportanceSearch(expression.left);
    const right = capturedImportanceSearch(expression.right);
    return expression.type === "and"
      ? sql`(${left}) and (${right})`
      : sql`(${left}) or (${right})`;
  }
  if (expression.type === "not") {
    return sql`not (${capturedImportanceSearch(expression.operand)})`;
  }
  if (expression.type === "text") {
    const query = expression.phrase
      ? sql`phraseto_tsquery('simple', ${expression.value})`
      : sql`plainto_tsquery('simple', ${expression.value})`;
    return sql`(${gmailCapturedSearchDocument} @@ ${query}
      or (${gmailCapturedSearchDocument} = ''::tsvector
        and gmail_capture_search_chunks_match(
          coalesce(${gmailCapturedMessage.bodySearchDocument}, gmail_capture_search_document(${gmailCapturedMessage.snapshot})),
          ${expression.value}, ${expression.phrase}
        )))`;
  }
  const { filter } = expression;
  const pattern = `%${filter.value.replaceAll(/[%_\\]/gu, "\\$&")}%`;
  let condition: SQL | undefined;
  if (["from", "to", "cc", "bcc", "subject"].includes(filter.type)) {
    condition = sql`exists (select 1 from jsonb_array_elements(${gmailCapturedMessage.snapshot}->'headers') h where lower(h->>'name') = ${filter.type} and h->>'value' ilike ${pattern})`;
  } else if (filter.type === "content") {
    condition = ilike(sql`coalesce(${gmailCapturedBodyText}, '')`, pattern);
  } else if (filter.type === "filename") {
    condition = sql`exists (select 1 from jsonb_array_elements(${gmailCapturedMessage.snapshot}->'attachments') a where a->>'fileName' ilike ${pattern})`;
  } else if (filter.type === "has" && filter.value === "attachment") {
    condition = sql`jsonb_array_length(${gmailCapturedMessage.snapshot}->'attachments') > 0`;
  } else if (filter.type === "is") {
    switch (filter.value) {
      case "read":
      case "unread": {
        const unread = sql`${gmailCapturedMessage.snapshot}->'labelIds' ? 'UNREAD'`;
        condition = filter.value === "read" ? sql`not (${unread})` : unread;
        break;
      }
      case "outbound":
      case "sent": {
        condition = sql`${gmailCapturedMessage.snapshot}->'labelIds' ? 'SENT'`;
        break;
      }
      case "inbound": {
        condition = sql`not (${gmailCapturedMessage.snapshot}->'labelIds' ? 'SENT')`;
        break;
      }
      case "inbox":
      case "spam":
      case "trash": {
        condition = sql`${gmailCapturedMessage.snapshot}->'labelIds' ? ${filter.value.toUpperCase()}`;
        break;
      }
      default: {
        break;
      }
    }
  } else if (filter.type === "label") {
    condition = sql`${gmailCapturedMessage.snapshot}->'labelIds' ? ${filter.value}`;
  } else if (
    ["before", "after", "newer_than", "older_than"].includes(filter.type)
  ) {
    const date =
      filter.type === "before" || filter.type === "after"
        ? parseAbsoluteDate(filter.value)
        : parseRelativeDate(filter.value, new Date());
    if (date && !Number.isNaN(date.getTime())) {
      condition =
        filter.type === "before" || filter.type === "older_than"
          ? lt(
              sql`to_timestamp(nullif(${gmailCapturedMessage.snapshot}->>'internalDate', '')::numeric / 1000)`,
              sql`${date.toISOString()}::timestamptz`
            )
          : gte(
              sql`to_timestamp(nullif(${gmailCapturedMessage.snapshot}->>'internalDate', '')::numeric / 1000)`,
              sql`${date.toISOString()}::timestamptz`
            );
    }
  }
  if (!condition) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This search contains an invalid filter value.",
    });
  }
  return filter.negated === true ? sql`not (${condition})` : condition;
};

export const listCapturedImportantMessages = async (input: {
  mailboxId: string;
  maxResults?: number;
  pageToken?: string;
  matchingMessageIds?: string[];
  matchingThreadIds?: string[];
  query?: string;
  searchExpression?: MailSearchExpression | null;
}): Promise<ListMessagesPageResult> => {
  const expression =
    input.searchExpression === undefined
      ? parseCapturedImportanceSearch(input.query)
      : input.searchExpression;
  const cursorSchema = z.object({
    messageId: z.string(),
    receivedAt: z.iso.datetime(),
  });
  let cursor: z.infer<typeof cursorSchema> | null = null;
  if (input.pageToken) {
    try {
      cursor = cursorSchema.parse(
        JSON.parse(Buffer.from(input.pageToken, "base64url").toString("utf-8"))
      );
    } catch {
      throw new ORPCError("BAD_REQUEST", {
        message: "The message page token is invalid.",
      });
    }
  }
  const receivedAt =
    sql<Date>`coalesce(to_timestamp(nullif(${gmailCapturedMessage.snapshot}->>'internalDate', '')::numeric / 1000), ${gmailCapturedMessage.capturedAt})`.mapWith(
      mailMessageImportance.receivedAt
    );
  const threadId = sql<string>`${gmailCapturedMessage.snapshot}->>'threadId'`;
  const matching = db
    .selectDistinctOn([threadId], {
      messageId: gmailCapturedMessage.messageId,
      receivedAt: receivedAt.as("receivedAt"),
      threadId: threadId.as("threadId"),
    })
    .from(gmailCapturedMessage)
    .where(
      and(
        eq(gmailCapturedMessage.mailboxId, input.mailboxId),
        mailboxAllowsImportance(input.mailboxId),
        isNull(gmailCapturedMessage.deletedAt),
        sql`not (${gmailCapturedMessage.snapshot}->'labelIds' ?| array['SENT','DRAFT','SPAM','TRASH'])`,
        sql`exists (select 1 from ${mailMessageImportance} i inner join ${gmailCapturedMessage} c on c."mailboxId" = i."mailboxId" and c."messageId" = i."messageId" where i."mailboxId" = ${gmailCapturedMessage.mailboxId} and i."threadId" = ${threadId} and coalesce(i."manualImportant", i."aiImportant", false) and c."deletedAt" is null and not (c.snapshot->'labelIds' ?| array['SENT','DRAFT','SPAM','TRASH']))`,
        input.matchingMessageIds
          ? inArray(gmailCapturedMessage.messageId, input.matchingMessageIds)
          : undefined,
        input.matchingThreadIds
          ? inArray(threadId, input.matchingThreadIds)
          : undefined,
        expression ? capturedImportanceSearch(expression) : undefined
      )
    )
    .orderBy(threadId, desc(receivedAt), desc(gmailCapturedMessage.messageId))
    .as("important_threads");
  const limit = Math.min(input.maxResults ?? 15, 100);
  const rows = await db
    .select()
    .from(matching)
    .where(
      cursor
        ? or(
            lt(matching.receivedAt, sql`${cursor.receivedAt}::timestamptz`),
            and(
              eq(matching.receivedAt, sql`${cursor.receivedAt}::timestamptz`),
              lt(matching.messageId, cursor.messageId)
            )
          )
        : undefined
    )
    .orderBy(desc(matching.receivedAt), desc(matching.messageId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const sources = page.length
    ? await loadImportanceSources(
        db,
        input.mailboxId,
        undefined,
        page.map((row) => row.threadId)
      )
    : [];
  const byId = new Map(sources.map((source) => [source.message.id, source]));
  const messages = await Promise.all(
    page.map(async (row): Promise<MessageListItem | null> => {
      const source = byId.get(row.messageId);
      if (!source) {
        return null;
      }
      const members = sources.filter(
        (item) => item.message.threadId === row.threadId
      );
      const { message } = source;
      return {
        from: message.from ?? undefined,
        id: row.messageId,
        internalDate: String(row.receivedAt.getTime()),
        isUnread: message.labelIds?.includes("UNREAD") === true,
        labelIds: message.labelIds,
        senderAvatarUrls: await getSenderAvatarUrls(message.from ?? undefined, {
          headers: message.headers ?? [],
        }),
        senderDomainAuthenticated: hasAuthenticatedFrom(
          message.from ?? undefined,
          message.headers ?? [],
          "mx.google.com"
        ),
        snippet: message.snippet ?? undefined,
        subject: message.subject ?? undefined,
        threadAttachmentCount: members.reduce(
          (count, member) => count + (member.message.attachments?.length ?? 0),
          0
        ),
        threadAttachmentNames: members.flatMap(
          (member) =>
            member.message.attachments?.map(
              (attachment) => attachment.fileName
            ) ?? []
        ),
        threadHasIncoming: true,
        threadId: row.threadId,
        threadIsImportant: true,
        threadLabelIds: [
          ...new Set(
            members.flatMap((member) => member.message.labelIds ?? [])
          ),
        ],
        threadMessageCount: members.length,
        threadUnreadMessageIds: members
          .filter(
            ({ message: member }) =>
              getMailConversationFolder(member) === "active" &&
              member.labelIds?.includes("UNREAD") === true
          )
          .map(({ message: member }) => member.id),
        to: message.to ?? undefined,
        unsubscribeKey: message.unsubscribeKey,
        unsubscribeMailto: message.unsubscribeMailto,
        unsubscribeOneClick: message.unsubscribeOneClick,
        unsubscribeUrl: message.unsubscribeUrl,
      };
    })
  );
  const last = page.at(-1);
  const [selected] = await db
    .select({ revision: mailbox.contentRevision })
    .from(mailbox)
    .where(eq(mailbox.id, input.mailboxId));
  return {
    historyId: `app:${selected.revision}`,
    messages: await hydrateMailImportance(
      input.mailboxId,
      messages.filter((message) => message !== null)
    ),
    nextPageToken:
      rows.length > limit && last
        ? Buffer.from(
            JSON.stringify({
              messageId: last.messageId,
              receivedAt: last.receivedAt.toISOString(),
            })
          ).toString("base64url")
        : undefined,
  };
};
