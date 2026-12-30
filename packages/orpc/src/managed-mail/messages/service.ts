import { createHash } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mailMessageImportance,
  mailSnooze,
  managedMailAttachment,
  managedMailMessage,
  managedMailMessageLabel,
  organizationMailDeliveryRecipient,
} from "@quieter/database/schema";
import type {
  MailPlacementUndoEffect,
  ManagedMailHeader,
  ManagedMailMailboxState,
} from "@quieter/database/schema";
import { getSingleFromAddress } from "@quieter/mail/authentication-results";
import { parseDraftAnchorFromHeaderReader } from "@quieter/mail/compose/draft-anchor";
import { matchesHistoryCorrespondent } from "@quieter/mail/correspondent-history";
import type {
  MailCommand,
  MailMutationTarget,
  MailMutationTargetResult,
  MailListCategory,
} from "@quieter/mail/data-plane";
import {
  MAILBOX_LABELS,
  getLatestConversationMessageId,
  getMailConversationFolder,
} from "@quieter/mail/messages";
import type {
  ListMessagesPageResult,
  MessageInspectorResult,
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/mail/messages";
import { getSenderAvatarUrls } from "@quieter/mail/sender-avatar";
import {
  and,
  asc,
  countDistinct,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lt,
  ne,
  not,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { hydrateMailImportance } from "../../mail-importance";
import { supersedeLockedMailPlacement } from "../../mail/placement-supersession";
import { publishMailboxChange } from "../../mailbox-changes";
import { getAuthorizedManagedMailbox } from "../../mailbox/access";
import { mailboxAllowsImportance } from "../../mailbox/importance-preference";
import {
  getOrganizationMailDelivery,
  groupDeliveryStatusesByMessage,
} from "../../organization-mail-delivery";
import { mailSnoozeVisibilityCondition } from "../../snooze/queries";
import { appendManagedMailboxContentChange } from "../changes";
import { updateManagedMessageLabelAssignments } from "../labels/repository";
import {
  createManagedQueryCondition,
  createManagedSearchCondition,
} from "../search/compiler";
import { parseManagedSearchQuery } from "../search/normalization";
import { getManagedDeliveredTo } from "./delivery-address";
import { deleteManagedMessages } from "./permanent-deletion";
import {
  managedAllMailCondition,
  managedVisibleAttachment,
} from "./visibility";

const MANAGED_MESSAGE_PAGE_SIZE = 15;

const managedMessageSummarySelection = {
  cc: managedMailMessage.cc,
  createdAt: managedMailMessage.createdAt,
  direction: managedMailMessage.direction,
  from: managedMailMessage.from,
  id: managedMailMessage.id,
  replyTo: managedMailMessage.replyTo,
  sentAt: managedMailMessage.sentAt,
  snippet: managedMailMessage.snippet,
  subject: managedMailMessage.subject,
  threadId: managedMailMessage.threadId,
  to: managedMailMessage.to,
};

type ManagedMessageSummaryRecord = Pick<
  typeof managedMailMessage.$inferSelect,
  keyof typeof managedMessageSummarySelection
>;

const managedMessagePresentationSelection = {
  ...managedMessageSummarySelection,
  bcc: managedMailMessage.bcc,
  headers: managedMailMessage.headers,
  inReplyTo: managedMailMessage.inReplyTo,
  isRead: managedMailMessage.isRead,
  mailboxState: managedMailMessage.mailboxState,
  messageHeaderId: managedMailMessage.messageHeaderId,
  providerMessageId: managedMailMessage.providerMessageId,
  references: managedMailMessage.references,
  updatedAt: managedMailMessage.updatedAt,
};

type ManagedMessagePresentationRecord = Pick<
  typeof managedMailMessage.$inferSelect,
  keyof typeof managedMessagePresentationSelection
> &
  Partial<
    Pick<typeof managedMailMessage.$inferSelect, "bodyHtml" | "bodyText">
  >;

const getManagedPrimarySystemLabelId = (message: {
  direction: "inbound" | "outbound";
  mailboxState: ManagedMailMailboxState;
}) => {
  if (message.mailboxState === "draft") {
    return MAILBOX_LABELS.drafts;
  }
  if (message.mailboxState === "trash") {
    return MAILBOX_LABELS.trash;
  }
  if (message.mailboxState === "spam") {
    return MAILBOX_LABELS.spam;
  }
  if (message.direction === "inbound" && message.mailboxState === "done") {
    return MAILBOX_LABELS.done;
  }
  return message.direction === "inbound"
    ? MAILBOX_LABELS.inbox
    : MAILBOX_LABELS.sent;
};

const getManagedSystemLabelIds = (message: {
  direction: "inbound" | "outbound";
  isRead: boolean;
  mailboxState: ManagedMailMailboxState;
}) => [
  getManagedPrimarySystemLabelId(message),
  ...(message.isRead ? [] : [MAILBOX_LABELS.unread]),
];

const getManagedHeader = (headers: ManagedMailHeader[], name: string) =>
  headers.find((header) => header.name.toLowerCase() === name.toLowerCase())
    ?.value;

export const getManagedMessageLabelIds = (
  message: {
    direction: "inbound" | "outbound";
    isRead: boolean;
    mailboxState: ManagedMailMailboxState;
  },
  customLabelIds: string[] = []
) => [...getManagedSystemLabelIds(message), ...customLabelIds];

const toMessageSummary = (record: ManagedMessageSummaryRecord) => ({
  cc: record.cc ?? undefined,
  date: record.sentAt.toISOString(),
  direction: record.direction,
  from: record.from,
  id: record.id,
  receivedAt: record.createdAt.toISOString(),
  replyTo: record.replyTo ?? undefined,
  snippet: record.snippet ?? undefined,
  subject: record.subject ?? undefined,
  threadId: record.threadId,
  to: record.to ?? undefined,
});

const toMessageListItem = async (
  record: ManagedMessagePresentationRecord,
  options: {
    attachments?: MessageListItem["attachments"];
    inlineImages?: MessageListItem["inlineImages"];
    attachmentCount?: number;
    attachmentNames?: string[];
    labelIds?: string[];
    sourceLabelIds?: string[];
    threadLabelIds?: string[];
    threadInboxIncomingMessageIds?: string[];
    threadMessageCount?: number;
  } = {}
): Promise<MessageListItem> => ({
  ...toMessageSummary(record),
  attachments: options.attachments,
  baseRevision:
    record.mailboxState === "draft"
      ? record.updatedAt.toISOString()
      : undefined,
  bcc: record.bcc ?? undefined,
  bodyHtml: record.bodyHtml ?? undefined,
  bodyText: record.bodyText ?? undefined,
  deliveredTo:
    record.direction === "inbound"
      ? getManagedDeliveredTo(record.headers)
      : undefined,
  draftAnchor: parseDraftAnchorFromHeaderReader((name) =>
    getManagedHeader(record.headers, name)
  ),
  draftId:
    record.mailboxState === "draft" ? record.providerMessageId : undefined,
  inReplyTo: record.inReplyTo ?? undefined,
  inlineImages: options.inlineImages,
  internalDate: String(record.sentAt.getTime()),
  isUnread: !record.isRead,
  labelIds: getManagedMessageLabelIds(record, options.labelIds),
  messageHeaderId: record.messageHeaderId ?? undefined,
  references: record.references ?? undefined,
  senderAvatarUrls: await getSenderAvatarUrls(record.from, {
    headers:
      record.direction === "inbound"
        ? record.headers.filter(({ source }) => source !== "envelope")
        : [],
  }),
  senderDomainAuthenticated:
    record.direction === "inbound" &&
    record.headers.some((header) => header.dmarcPassed === true) &&
    getSingleFromAddress(record.from, record.headers) !== undefined,
  sourceRevision:
    options.sourceLabelIds === undefined
      ? undefined
      : createHash("sha256")
          .update(
            JSON.stringify([
              record.updatedAt.toISOString(),
              options.sourceLabelIds.toSorted(),
            ])
          )
          .digest("base64url"),
  threadAttachmentCount: options.attachmentCount,
  threadAttachmentNames: options.attachmentNames,
  threadInboxIncomingMessageIds: options.threadInboxIncomingMessageIds,
  threadLabelIds: options.threadLabelIds,
  threadMessageCount: options.threadMessageCount,
});

const managedInboxCondition = and(
  eq(managedMailMessage.direction, "inbound"),
  eq(managedMailMessage.mailboxState, "active")
);

export const getManagedMessageCategoryCondition = (
  category: MailListCategory
) => {
  if (category === "all") {
    return inArray(managedMailMessage.mailboxState, [
      "active",
      "done",
      "draft",
    ]);
  }
  if (category === "important") {
    return and(
      mailboxAllowsImportance(managedMailMessage.mailboxId),
      eq(managedMailMessage.direction, "inbound"),
      inArray(managedMailMessage.mailboxState, ["active", "done"]),
      sql`exists (select 1 from ${mailMessageImportance} i inner join ${managedMailMessage} m on m."mailboxId" = i."mailboxId" and m.id = i."messageId" where i."mailboxId" = ${managedMailMessage.mailboxId} and i."threadId" = ${managedMailMessage.threadId} and coalesce(i."manualImportant", i."aiImportant", false) and m.direction = 'inbound' and m."mailboxState" in ('active', 'done'))`
    );
  }
  if (category === "done") {
    return and(
      eq(managedMailMessage.direction, "inbound"),
      eq(managedMailMessage.mailboxState, "done"),
      not(
        mailSnoozeVisibilityCondition({
          kind: "owns-placement",
          mailboxId: managedMailMessage.mailboxId,
          threadId: managedMailMessage.threadId,
        })
      ),
      sql`not exists (select 1 from ${managedMailMessage} incoming where incoming."mailboxId" = ${managedMailMessage.mailboxId} and incoming."threadId" = ${managedMailMessage.threadId} and incoming.direction = 'inbound' and incoming."mailboxState" = 'active')`
    );
  }
  if (category === "later") {
    return and(
      eq(managedMailMessage.direction, "inbound"),
      inArray(managedMailMessage.mailboxState, ["active", "done"]),
      mailSnoozeVisibilityCondition({
        kind: "later",
        mailboxId: managedMailMessage.mailboxId,
        threadId: managedMailMessage.threadId,
      })
    );
  }
  if (category === "inbox") {
    return managedInboxCondition;
  }
  if (category === "unread") {
    return and(
      eq(managedMailMessage.direction, "inbound"),
      eq(managedMailMessage.isRead, false),
      inArray(managedMailMessage.mailboxState, ["active", "done"])
    );
  }
  if (category === "sent") {
    return and(
      eq(managedMailMessage.direction, "outbound"),
      eq(managedMailMessage.mailboxState, "active")
    );
  }
  if (category === "drafts") {
    return eq(managedMailMessage.mailboxState, "draft");
  }
  if (category === "spam") {
    return eq(managedMailMessage.mailboxState, "spam");
  }
  if (category === "trash") {
    return eq(managedMailMessage.mailboxState, "trash");
  }
  return null;
};

const parseManagedPageCursor = (pageToken: string | undefined) => {
  if (!pageToken) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(pageToken, "base64url").toString("utf-8")
    );
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("id" in parsed) ||
      !("sentAt" in parsed)
    ) {
      throw new TypeError("Invalid cursor shape.");
    }
    const { id, sentAt: sentAtValue } = parsed;
    if (typeof id !== "string" || typeof sentAtValue !== "string") {
      throw new TypeError("Invalid cursor shape.");
    }
    const sentAt = new Date(sentAtValue);
    if (Number.isNaN(sentAt.getTime())) {
      throw new TypeError("Invalid cursor date.");
    }
    return { id, sentAt };
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "The message page token is invalid.",
    });
  }
};

const encodeManagedPageCursor = (record: { id: string; sentAt: Date }) =>
  Buffer.from(
    JSON.stringify({ id: record.id, sentAt: record.sentAt.toISOString() })
  ).toString("base64url");

const selectManagedThreadAnchors = (
  where: SQL | undefined,
  preferPublished = false
) => {
  const order = [
    managedMailMessage.threadId,
    ...(preferPublished
      ? [sql`${managedMailMessage.mailboxState} = 'draft'`]
      : []),
    desc(managedMailMessage.sentAt),
    desc(managedMailMessage.id),
  ];
  return {
    full: () =>
      db
        .selectDistinctOn(
          [managedMailMessage.threadId],
          managedMessagePresentationSelection
        )
        .from(managedMailMessage)
        .where(where)
        .orderBy(...order)
        .as("matched_messages"),
    summary: () =>
      db
        .selectDistinctOn(
          [managedMailMessage.threadId],
          managedMessageSummarySelection
        )
        .from(managedMailMessage)
        .where(where)
        .orderBy(...order)
        .as("matched_messages"),
  };
};

const projectManagedThreadSummaries = async (
  mailboxId: string,
  records: ManagedMessageSummaryRecord[]
): Promise<MessageListItem[]> => {
  if (records.length === 0) {
    return [];
  }
  // Snooze reconciliation only needs one incoming ID absent from its snapshot.
  const incoming = await db
    .selectDistinctOn([managedMailMessage.threadId], {
      id: managedMailMessage.id,
      threadId: managedMailMessage.threadId,
    })
    .from(mailSnooze)
    .innerJoin(
      managedMailMessage,
      and(
        eq(managedMailMessage.mailboxId, mailSnooze.mailboxId),
        eq(managedMailMessage.threadId, mailSnooze.threadId)
      )
    )
    .where(
      and(
        eq(mailSnooze.mailboxId, mailboxId),
        inArray(
          mailSnooze.threadId,
          records.map((record) => record.threadId)
        ),
        eq(mailSnooze.status, "active"),
        managedInboxCondition,
        sql`not (${mailSnooze.knownIncomingMessageIds} ? ${managedMailMessage.id})`
      )
    );
  const incomingByThread = new Map(
    incoming.map(({ id, threadId }) => [threadId, [id]])
  );
  return records.map((record) => ({
    ...toMessageSummary(record),
    threadInboxIncomingMessageIds: incomingByThread.get(record.threadId),
  }));
};

const projectManagedThreadAnchors = async (
  mailboxId: string,
  pageRecords: ManagedMessagePresentationRecord[],
  {
    correspondentEmail,
    preferredAnchorIds,
  }: {
    correspondentEmail?: string;
    preferredAnchorIds?: ReadonlyMap<string, string>;
  }
): Promise<MessageListItem[]> => {
  const threadIds = pageRecords.map((record) => record.threadId);
  if (threadIds.length === 0) {
    return [];
  }
  const where = and(
    eq(managedMailMessage.mailboxId, mailboxId),
    inArray(managedMailMessage.threadId, threadIds)
  );
  const [aggregates, threadStates] = await Promise.all([
    db
      .select({
        attachmentCount: countDistinct(managedMailAttachment.id),
        attachments: sql<
          Pick<typeof managedMailAttachment.$inferSelect, "id" | "fileName">[]
        >`coalesce(jsonb_agg(distinct jsonb_build_object('id', ${managedMailAttachment.id}, 'fileName', ${managedMailAttachment.fileName})) filter (where ${isNotNull(managedMailAttachment.id)}), '[]'::jsonb)`,
        labelIds: sql<
          string[]
        >`coalesce(jsonb_agg(distinct ${managedMailMessageLabel.labelId}) filter (where ${isNotNull(managedMailMessageLabel.labelId)}), '[]'::jsonb)`,
        messageCount: countDistinct(managedMailMessage.id),
        sourceLabels:
          correspondentEmail === undefined
            ? sql<[string, string][]>`'[]'::jsonb`
            : sql<
                [string, string][]
              >`coalesce(jsonb_agg(distinct jsonb_build_array(${managedMailMessage.id}, ${managedMailMessageLabel.labelId})) filter (where ${isNotNull(managedMailMessageLabel.labelId)}), '[]'::jsonb)`,
        threadId: managedMailMessage.threadId,
      })
      .from(managedMailMessage)
      .leftJoin(
        managedMailMessageLabel,
        eq(managedMailMessage.id, managedMailMessageLabel.messageId)
      )
      .leftJoin(
        managedMailAttachment,
        and(
          eq(managedMailMessage.id, managedMailAttachment.messageId),
          managedVisibleAttachment
        )
      )
      .where(where)
      .groupBy(managedMailMessage.threadId),
    db
      .select(managedMessagePresentationSelection)
      .from(managedMailMessage)
      .where(where),
  ]);
  const labelIdsByThreadId = new Map<string, string[]>();
  const threadLabelIdsByThreadId = new Map<string, Set<string>>();
  for (const aggregate of aggregates) {
    labelIdsByThreadId.set(aggregate.threadId, aggregate.labelIds);
    threadLabelIdsByThreadId.set(
      aggregate.threadId,
      new Set(aggregate.labelIds)
    );
  }
  const inboxIncomingMessageIdsByThreadId = new Map<string, string[]>();
  const statesByThread = Map.groupBy(threadStates, ({ threadId }) => threadId);
  const preferredAnchorsByThreadId = new Map<
    string,
    ManagedMessagePresentationRecord
  >();
  for (const state of threadStates) {
    if (
      state.mailboxState !== "draft" &&
      preferredAnchorIds?.get(state.threadId) === state.id
    ) {
      preferredAnchorsByThreadId.set(state.threadId, state);
    }
    if (state.direction === "inbound" && state.mailboxState === "active") {
      const messageIds =
        inboxIncomingMessageIdsByThreadId.get(state.threadId) ?? [];
      messageIds.push(state.id);
      inboxIncomingMessageIdsByThreadId.set(state.threadId, messageIds);
    }
    const labelIds =
      threadLabelIdsByThreadId.get(state.threadId) ?? new Set<string>();
    for (const labelId of getManagedSystemLabelIds(state)) {
      labelIds.add(labelId);
    }
    threadLabelIdsByThreadId.set(state.threadId, labelIds);
  }
  const messageCountByThreadId = new Map(
    aggregates.map((record) => [record.threadId, record.messageCount])
  );
  const attachmentSummaryByThreadId = new Map(
    aggregates.map((record) => [record.threadId, record])
  );
  const exactAnchorsByThreadId = new Map<
    string,
    ManagedMessagePresentationRecord
  >();
  if (correspondentEmail !== undefined) {
    for (const record of threadStates) {
      if (
        !matchesHistoryCorrespondent(
          {
            bcc: record.bcc ?? undefined,
            cc: record.cc ?? undefined,
            from: record.from,
            labelIds: getManagedMessageLabelIds(record),
            to: record.to ?? undefined,
          },
          correspondentEmail
        )
      ) {
        continue;
      }
      const anchor = exactAnchorsByThreadId.get(record.threadId);
      if (
        anchor === undefined ||
        record.sentAt.getTime() > anchor.sentAt.getTime() ||
        (record.sentAt.getTime() === anchor.sentAt.getTime() &&
          record.id > anchor.id)
      ) {
        exactAnchorsByThreadId.set(record.threadId, record);
      }
    }
  }
  const anchors =
    correspondentEmail === undefined
      ? pageRecords.map(
          (record) => preferredAnchorsByThreadId.get(record.threadId) ?? record
        )
      : pageRecords.flatMap((record) => {
          const anchor = exactAnchorsByThreadId.get(record.threadId);
          return anchor === undefined ? [] : [anchor];
        });

  return await hydrateMailImportance(
    mailboxId,
    await Promise.all(
      anchors.map(async (record) => {
        const row = await toMessageListItem(record, {
          attachmentCount:
            attachmentSummaryByThreadId.get(record.threadId)?.attachmentCount ??
            0,
          attachmentNames:
            attachmentSummaryByThreadId
              .get(record.threadId)
              ?.attachments.map((attachment) => attachment.fileName) ?? [],
          labelIds: labelIdsByThreadId.get(record.threadId) ?? [],
          sourceLabelIds:
            correspondentEmail === undefined
              ? undefined
              : (attachmentSummaryByThreadId
                  .get(record.threadId)
                  ?.sourceLabels.filter(([id]) => id === record.id)
                  .map(([, labelId]) => labelId) ?? []),
          threadInboxIncomingMessageIds:
            inboxIncomingMessageIdsByThreadId.get(record.threadId) ?? [],
          threadLabelIds: [
            ...(threadLabelIdsByThreadId.get(record.threadId) ?? []),
          ],
          threadMessageCount: messageCountByThreadId.get(record.threadId) ?? 1,
        });
        const members = statesByThread.get(record.threadId) ?? [];
        const folder = getMailConversationFolder(row);
        return {
          ...row,
          threadHasIncoming: members.some(
            (member) =>
              member.direction === "inbound" && member.mailboxState !== "draft"
          ),
          threadLatestMessageId: getLatestConversationMessageId(
            members.map((member) => ({
              id: member.id,
              internalDate: String(member.sentAt.getTime()),
              labelIds: getManagedSystemLabelIds(member),
            }))
          ),
          threadUnreadMessageIds: members
            .filter(
              (member) =>
                !member.isRead &&
                folder !== undefined &&
                getMailConversationFolder({
                  labelIds: getManagedSystemLabelIds(member),
                }) === folder
            )
            .map(({ id }) => id),
        };
      })
    )
  );
};

export const listManagedMessages = async (input: {
  category: MailListCategory;
  correspondentEmail?: string;
  mailboxId: string;
  maxResults?: number;
  pageToken?: string;
  projection?: "summary";
  query?: string;
  receivedAfter?: Date;
  scope?: "all_mail";
  threadIds?: string[];
  userId: string;
}): Promise<ListMessagesPageResult> => {
  const selectedMailbox = await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });

  const { category, scope } = input;
  const categoryCondition =
    scope === "all_mail"
      ? managedAllMailCondition
      : getManagedMessageCategoryCondition(category);
  if (!categoryCondition) {
    return { messages: [], resultSizeEstimate: 0 };
  }

  const search = parseManagedSearchQuery(input.query);
  const searchCondition = createManagedQueryCondition(
    input.mailboxId,
    input.query,
    search
  );
  const correspondentEmail = input.correspondentEmail?.trim().toLowerCase();
  const correspondentCondition =
    correspondentEmail === undefined
      ? undefined
      : createManagedSearchCondition(
          input.mailboxId,
          {
            filters: (["from", "to", "cc", "bcc"] as const).map((type) => ({
              type,
              value: correspondentEmail,
            })),
            text: "",
          },
          { matchMode: "any" }
        );
  const where = and(
    eq(managedMailMessage.mailboxId, input.mailboxId),
    categoryCondition,
    searchCondition,
    correspondentCondition,
    // Apply the receipt cutoff before choosing the thread anchor by sender date.
    input.receivedAfter === undefined
      ? undefined
      : gt(managedMailMessage.createdAt, input.receivedAfter),
    input.threadIds
      ? inArray(managedMailMessage.threadId, input.threadIds)
      : undefined
  );
  const limit = Math.min(input.maxResults ?? MANAGED_MESSAGE_PAGE_SIZE, 100);
  const listDrafts = category === "drafts" && scope === undefined;
  const cursor = parseManagedPageCursor(input.pageToken);
  const anchors = selectManagedThreadAnchors(where, category === "all");
  const afterCursor = ({ sentAt, id }: ReturnType<typeof anchors.summary>) =>
    cursor
      ? or(
          lt(sentAt, cursor.sentAt),
          and(eq(sentAt, cursor.sentAt), lt(id, cursor.id))
        )
      : undefined;
  const projectPage = async <T extends ManagedMessageSummaryRecord>(
    records: T[],
    project: (
      mailboxId: string,
      rows: T[],
      options: { correspondentEmail?: string }
    ) => Promise<MessageListItem[]>
  ) => {
    const pageRecords = records.slice(0, limit);
    const last = pageRecords.at(-1);
    return {
      historyId: String(selectedMailbox.contentRevision),
      messages: await project(input.mailboxId, pageRecords, {
        correspondentEmail,
      }),
      nextPageToken:
        records.length > limit && last !== undefined
          ? encodeManagedPageCursor(last)
          : undefined,
    };
  };
  if (
    !listDrafts &&
    input.projection === "summary" &&
    correspondentEmail === undefined
  ) {
    const summary = anchors.summary();
    return await projectPage(
      await db
        .select()
        .from(summary)
        .where(afterCursor(summary))
        .orderBy(desc(summary.sentAt), desc(summary.id))
        .limit(limit + 1),
      projectManagedThreadSummaries
    );
  }
  const full = listDrafts
    ? db
        .select(managedMessagePresentationSelection)
        .from(managedMailMessage)
        .where(where)
        .as("matched_messages")
    : anchors.full();
  return await projectPage(
    await db
      .select()
      .from(full)
      .where(afterCursor(full))
      .orderBy(desc(full.sentAt), desc(full.id))
      .limit(limit + 1),
    projectManagedThreadAnchors
  );
};

export const listManagedConversationRows = async (input: {
  mailboxId: string;
  preferredAnchorIds?: ReadonlyMap<string, string>;
  threadIds: readonly string[];
  userId: string;
}): Promise<MessageListItem[]> => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });
  const threadIds = [...new Set(input.threadIds)];
  if (threadIds.length === 0) {
    return [];
  }
  const anchors = selectManagedThreadAnchors(
    and(
      eq(managedMailMessage.mailboxId, input.mailboxId),
      inArray(managedMailMessage.threadId, threadIds),
      ne(managedMailMessage.mailboxState, "draft")
    )
  );
  const records = await db.select().from(anchors.full());
  return await projectManagedThreadAnchors(input.mailboxId, records, {
    preferredAnchorIds: input.preferredAnchorIds,
  });
};

type ThreadPage = { messageId?: string; pageToken?: string };

const selectThreadPage = async (where: SQL | undefined, page: ThreadPage) => {
  if (page.messageId !== undefined && page.pageToken !== undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Use a message ID or a page token, not both.",
    });
  }
  const cursor = parseManagedPageCursor(page.pageToken);
  const message = managedMailMessage;
  // Measure stored bodies in PostgreSQL before loading any of them into the Worker.
  const candidates = await db
    .select({
      bytes: sql<number>`coalesce(octet_length(${message.bodyText}), 0) + coalesce(octet_length(${message.bodyHtml}), 0)`,
      id: message.id,
      sentAt: message.sentAt,
    })
    .from(message)
    .where(
      and(
        where,
        page.messageId === undefined
          ? undefined
          : eq(message.id, page.messageId),
        cursor
          ? or(
              gt(message.sentAt, cursor.sentAt),
              and(eq(message.sentAt, cursor.sentAt), gt(message.id, cursor.id))
            )
          : undefined
      )
    )
    .orderBy(asc(message.sentAt), asc(message.id))
    .limit(MANAGED_MESSAGE_PAGE_SIZE + 1);
  const maxBytes = 2 * 1024 * 1024;
  let total = 0;
  const ids: string[] = [];
  for (const record of candidates) {
    if (
      ids.length === MANAGED_MESSAGE_PAGE_SIZE ||
      (ids.length > 0 && total + record.bytes > maxBytes)
    ) {
      break;
    }
    ids.push(record.id);
    total += record.bytes;
  }
  const last = candidates[ids.length - 1];
  return {
    ids,
    nextPageToken:
      ids.length > 0 && ids.length < candidates.length
        ? encodeManagedPageCursor(last)
        : undefined,
    omitBody: total > maxBytes,
  };
};

export const getManagedThread = async (input: {
  mailboxId: string;
  scope?: "all_mail";
  page?: ThreadPage;
  threadId: string;
  userId: string;
}): Promise<
  ThreadMessagesResult & { nextPageToken?: string; bodyOmitted?: boolean }
> => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });
  const where = and(
    eq(managedMailMessage.mailboxId, input.mailboxId),
    eq(managedMailMessage.threadId, input.threadId),
    input.scope === "all_mail" ? managedAllMailCondition : undefined
  );
  const page = input.page
    ? await selectThreadPage(where, input.page)
    : undefined;
  const records = await db
    .select({
      ...managedMessagePresentationSelection,
      bodyHtml:
        page?.omitBody === true ? sql<null>`null` : managedMailMessage.bodyHtml,
      bodyText:
        page?.omitBody === true ? sql<null>`null` : managedMailMessage.bodyText,
    })
    .from(managedMailMessage)
    .where(
      and(where, page ? inArray(managedMailMessage.id, page.ids) : undefined)
    )
    .orderBy(asc(managedMailMessage.sentAt), asc(managedMailMessage.id));

  if (records.length === 0) {
    throw new ORPCError("NOT_FOUND", { message: "Message thread not found." });
  }

  const [assignments, attachments] = await Promise.all([
    db
      .select({
        labelId: managedMailMessageLabel.labelId,
        messageId: managedMailMessageLabel.messageId,
      })
      .from(managedMailMessageLabel)
      .where(
        and(
          eq(managedMailMessageLabel.mailboxId, input.mailboxId),
          inArray(
            managedMailMessageLabel.messageId,
            records.map((record) => record.id)
          )
        )
      ),
    db
      .select()
      .from(managedMailAttachment)
      .where(
        and(
          eq(managedMailAttachment.mailboxId, input.mailboxId),
          inArray(
            managedMailAttachment.messageId,
            records.map((record) => record.id)
          )
        )
      ),
  ]);
  const labelIdsByMessageId = new Map<string, string[]>();
  for (const assignment of assignments) {
    const labelIds = labelIdsByMessageId.get(assignment.messageId) ?? [];
    labelIds.push(assignment.labelId);
    labelIdsByMessageId.set(assignment.messageId, labelIds);
  }
  const attachmentsByMessageId = new Map<
    string,
    NonNullable<MessageListItem["attachments"]>
  >();
  const inlineImagesByMessageId = new Map<
    string,
    NonNullable<MessageListItem["inlineImages"]>
  >();
  for (const attachment of attachments) {
    if (attachment.inline && attachment.contentId) {
      const images = inlineImagesByMessageId.get(attachment.messageId) ?? [];
      images.push({
        attachmentId: attachment.id,
        contentId: attachment.contentId.replaceAll(/^<|>$/gu, ""),
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        size: attachment.size,
      });
      inlineImagesByMessageId.set(attachment.messageId, images);
      continue;
    }
    const messageAttachments =
      attachmentsByMessageId.get(attachment.messageId) ?? [];
    messageAttachments.push({
      attachmentId: attachment.id,
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      size: attachment.size,
    });
    attachmentsByMessageId.set(attachment.messageId, messageAttachments);
  }
  const messages = await Promise.all(
    records.map(
      async (record) =>
        await toMessageListItem(record, {
          attachmentCount: attachmentsByMessageId.get(record.id)?.length ?? 0,
          attachments: attachmentsByMessageId.get(record.id) ?? [],
          inlineImages: inlineImagesByMessageId.get(record.id) ?? [],
          labelIds: labelIdsByMessageId.get(record.id) ?? [],
          sourceLabelIds: labelIdsByMessageId.get(record.id) ?? [],
          threadMessageCount: records.length,
        })
    )
  );
  const threadLabelIds = [
    ...new Set(messages.flatMap((message) => message.labelIds ?? [])),
  ];
  const threadInboxIncomingMessageIds = records
    .filter(
      (record) =>
        record.direction === "inbound" && record.mailboxState === "active"
    )
    .map((record) => record.id);
  return {
    ...(page
      ? { bodyOmitted: page.omitBody, nextPageToken: page.nextPageToken }
      : {}),
    messages: await hydrateMailImportance(
      input.mailboxId,
      messages.map((message) => ({
        ...message,
        threadInboxIncomingMessageIds,
        threadLabelIds,
      }))
    ),
    snippet: messages.at(-1)?.snippet,
    subject: messages.find((message) => !!message.subject)?.subject,
    threadId: input.threadId,
  };
};

export const getManagedMessageInspector = async (input: {
  mailboxId: string;
  messageId: string;
  userId: string;
}): Promise<MessageInspectorResult> => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    userId: input.userId,
  });
  const [record] = await db
    .select()
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.id, input.messageId),
        eq(managedMailMessage.mailboxId, input.mailboxId)
      )
    )
    .limit(1);

  if (record === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Message not found." });
  }

  return {
    bcc: record.bcc ?? undefined,
    cc: record.cc ?? undefined,
    date: record.sentAt.toISOString(),
    from: record.from,
    headers: record.headers,
    id: record.id,
    internalDate: String(record.sentAt.getTime()),
    messageHeaderId: record.messageHeaderId ?? undefined,
    references: record.references ?? undefined,
    replyTo: record.replyTo ?? undefined,
    snippet: record.snippet ?? undefined,
    subject: record.subject ?? undefined,
    to: record.to ?? undefined,
  };
};

const resolveManagedMoveMailboxState = (
  destination: "inbox" | "spam" | "trash"
): ManagedMailMailboxState => {
  if (destination === "inbox") {
    return "active";
  }
  return destination;
};

export const patchManagedMessageState = async (
  tx: DatabaseTransaction,
  input: {
    mailboxId: string;
    messageIds: string[];
    now: Date;
    patch:
      | { isRead: boolean }
      | { mailboxState: ManagedMailMailboxState }
      | { addIds: string[]; removeIds: string[] };
    userId: string;
  }
) => {
  const { patch } = input;
  const baseCondition = and(
    eq(managedMailMessage.mailboxId, input.mailboxId),
    inArray(managedMailMessage.id, input.messageIds),
    "mailboxState" in patch
      ? ne(managedMailMessage.mailboxState, "draft")
      : undefined
  );
  if (!("addIds" in patch)) {
    await tx
      .update(managedMailMessage)
      .set({
        ...patch,
        updatedAt:
          "isRead" in patch
            ? sql`case when ${managedMailMessage.mailboxState} = 'draft' then ${managedMailMessage.updatedAt} else ${input.now.toISOString()}::timestamp end`
            : input.now,
      })
      .where(baseCondition);
    return;
  }
  await updateManagedMessageLabelAssignments({
    addLabelIds: patch.addIds,
    database: tx,
    mailboxId: input.mailboxId,
    messageIds: input.messageIds,
    removeLabelIds: patch.removeIds,
    source: "manual",
    userId: input.userId,
  });
};

const updateManagedMessageState = async (input: {
  mailboxId: string;
  messageId: string;
  changes: { isRead: boolean } | { mailboxState: ManagedMailMailboxState };
  userId: string;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager", "responder"],
    userId: input.userId,
  });
  const {
    committed: change,
    record,
    customLabels,
  } = await db.transaction(async (tx) => {
    const [lockedRecord] = await tx
      .select({
        direction: managedMailMessage.direction,
        isRead: managedMailMessage.isRead,
        mailboxState: managedMailMessage.mailboxState,
        threadId: managedMailMessage.threadId,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          "mailboxState" in input.changes
            ? ne(managedMailMessage.mailboxState, "draft")
            : undefined,
          eq(managedMailMessage.id, input.messageId)
        )
      )
      .limit(1)
      .for("update");
    if (lockedRecord === undefined) {
      throw new ORPCError("NOT_FOUND", { message: "Message not found." });
    }
    if ("mailboxState" in input.changes) {
      await supersedeLockedMailPlacement(tx, {
        mailboxId: input.mailboxId,
        messageIds: [input.messageId],
        provider: "managed",
        snoozeScope:
          input.changes.mailboxState === "active"
            ? "thread"
            : { hiddenMessageIds: [input.messageId] },
        threadIds: [lockedRecord.threadId],
      });
    }
    await patchManagedMessageState(tx, {
      mailboxId: input.mailboxId,
      messageIds: [input.messageId],
      now: new Date(),
      patch: input.changes,
      userId: input.userId,
    });
    const committed = await appendManagedMailboxContentChange(tx, {
      changes: [
        {
          kind: "message.labels",
          messageId: input.messageId,
          threadId: lockedRecord.threadId,
        },
      ],
      mailboxId: input.mailboxId,
    });
    const selectedCustomLabels = await tx
      .select({ labelId: managedMailMessageLabel.labelId })
      .from(managedMailMessageLabel)
      .where(eq(managedMailMessageLabel.messageId, input.messageId));
    return {
      committed,
      customLabels: selectedCustomLabels,
      record: lockedRecord,
    };
  });

  await publishMailboxChange(change);
  const updated = { ...record, ...input.changes };
  return {
    id: input.messageId,
    isUnread: !updated.isRead,
    labelIds: getManagedMessageLabelIds(
      updated,
      customLabels.map((assignment) => assignment.labelId)
    ),
  };
};

/**
 * Deletes the chosen mail that is in Trash or Spam for good. Messages that are
 * already gone count as deleted, so repeating a request is safe.
 */
export const deleteManagedMail = async (input: {
  mailboxId: string;
  targets: MailMutationTarget[];
  userId: string;
}) => {
  const requestedIds = [
    ...new Set(input.targets.flatMap(({ messageIds }) => messageIds)),
  ];
  const conversationIds = input.targets.flatMap(
    ({ conversationFolder, threadId }) =>
      conversationFolder === undefined ? [] : [threadId]
  );
  const result = await db.transaction(async (tx) => {
    await getAuthorizedManagedMailbox(
      {
        mailboxId: input.mailboxId,
        requiredRoles: ["manager"],
        userId: input.userId,
      },
      tx
    );
    const records = await tx
      .select({
        direction: managedMailMessage.direction,
        id: managedMailMessage.id,
        isRead: managedMailMessage.isRead,
        mailboxState: managedMailMessage.mailboxState,
        threadId: managedMailMessage.threadId,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          or(
            inArray(managedMailMessage.id, requestedIds),
            inArray(managedMailMessage.threadId, conversationIds)
          )
        )
      )
      .orderBy(asc(managedMailMessage.id))
      .for("update");
    const existingIds = new Set(records.map(({ id }) => id));
    const chosen = input.targets.map((target) => ({
      ids: records.flatMap((record) =>
        record.threadId === target.threadId &&
        (target.conversationFolder === undefined
          ? target.messageIds.includes(record.id)
          : getMailConversationFolder({
              labelIds: getManagedSystemLabelIds(record),
            }) === target.conversationFolder)
          ? [record.id]
          : []
      ),
      target,
    }));
    const deleted = await deleteManagedMessages(tx, {
      mailboxId: input.mailboxId,
      messageIds: chosen.flatMap(({ ids }) => ids),
    });
    const deletedIds = new Set(deleted.map(({ id }) => id));
    const committed =
      deleted.length === 0
        ? null
        : await appendManagedMailboxContentChange(tx, {
            changes: deleted.map(({ id, threadId }) => ({
              kind: "message.deleted",
              messageId: id,
              threadId,
            })),
            mailboxId: input.mailboxId,
          });
    return {
      committed,
      targets: chosen.map(({ ids, target }): MailMutationTargetResult => {
        const goneIds = target.messageIds.filter((id) => !existingIds.has(id));
        // A conversation that left the folder still exists somewhere else.
        const keptAny =
          target.conversationFolder === undefined
            ? target.messageIds.some(
                (id) => existingIds.has(id) && !deletedIds.has(id)
              )
            : ids.some((id) => !deletedIds.has(id)) ||
              (ids.length === 0 &&
                records.some(({ threadId }) => threadId === target.threadId));
        return {
          appliedMessageIds: [
            ...ids.filter((id) => deletedIds.has(id)),
            ...goneIds,
          ],
          ...(keptAny
            ? {
                message:
                  "Some messages are no longer in Trash or Spam, or are still being sent.",
                status: "failed",
              }
            : { status: "applied" }),
          threadId: target.threadId,
        };
      }),
    };
  });
  await publishMailboxChange(result.committed);
  return {
    revision: result.committed?.contentRevision ?? null,
    targets: result.targets,
  };
};

export const applyManagedMessageChanges = async (input: {
  command: Exclude<
    MailCommand,
    { kind: "delete-permanently" | "set-importance" | "set-placement" }
  >;
  mailboxId: string;
  supersedePlacement: "retire-snoozes" | "defer-snoozes" | undefined;
  targets: MailMutationTarget[];
  userId: string;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager", "responder"],
    userId: input.userId,
  });
  const messageIds = [
    ...new Set(
      input.targets
        .flatMap((target) => target.messageIds)
        .map((id) => id.trim())
        .filter(Boolean)
    ),
  ];
  const conversationIds = input.targets.flatMap(
    ({ conversationFolder, threadId }) =>
      conversationFolder === undefined ? [] : [threadId]
  );

  const { command } = input;
  const result = await db.transaction(async (tx) => {
    const records = await tx
      .select({
        direction: managedMailMessage.direction,
        id: managedMailMessage.id,
        isRead: managedMailMessage.isRead,
        mailboxState: managedMailMessage.mailboxState,
        threadId: managedMailMessage.threadId,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          or(
            inArray(managedMailMessage.id, messageIds),
            inArray(managedMailMessage.threadId, conversationIds)
          )
        )
      )
      .orderBy(asc(managedMailMessage.id))
      .for("update");
    const threadIdByMessageId = new Map(
      records.map((record) => [record.id, record.threadId])
    );
    const eligibleRecords =
      command.kind === "move"
        ? records.filter(({ mailboxState }) => mailboxState !== "draft")
        : records;
    const eligibleIds = new Set(eligibleRecords.map(({ id }) => id));
    const recordsByThread = Map.groupBy(
      eligibleRecords,
      ({ threadId }) => threadId
    );
    const appliedIds = new Set<string>();
    const targets = input.targets.map((target): MailMutationTargetResult => {
      const { conversationFolder, threadId } = target;
      const requestedIdsMatch = target.messageIds.every(
        (id) => threadIdByMessageId.get(id) === threadId
      );
      let matchingIds = requestedIdsMatch
        ? target.messageIds.filter((id) => eligibleIds.has(id))
        : [];
      if (conversationFolder !== undefined) {
        matchingIds = (recordsByThread.get(threadId) ?? [])
          .filter(
            (record) =>
              getMailConversationFolder({
                labelIds: getManagedSystemLabelIds(record),
              }) === conversationFolder
          )
          .map(({ id }) => id);
      }
      for (const id of matchingIds) {
        appliedIds.add(id);
      }
      return {
        ...(conversationFolder === undefined && command.kind !== "move"
          ? {}
          : { appliedMessageIds: matchingIds }),
        status: matchingIds.length > 0 ? "applied" : "failed",
        threadId,
      };
    });
    const appliedMessageIds = [...appliedIds];
    if (appliedMessageIds.length === 0) {
      return { committed: null, targets, undoEffects: [] };
    }
    let patch: Parameters<typeof patchManagedMessageState>[1]["patch"];
    if (command.kind === "set-read") {
      patch = { isRead: command.read };
    } else if (command.kind === "move") {
      patch = {
        mailboxState: resolveManagedMoveMailboxState(command.destination),
      };
    } else {
      patch = command;
    }
    const appliedRecords = records.filter((record) =>
      appliedIds.has(record.id)
    );
    if (input.supersedePlacement !== undefined) {
      await supersedeLockedMailPlacement(tx, {
        mailboxId: input.mailboxId,
        provider: "managed",
        snoozeScope:
          input.supersedePlacement === "retire-snoozes" ? "thread" : "none",
        threadIds: [...new Set(appliedRecords.map(({ threadId }) => threadId))],
      });
    }
    const now = new Date();
    await patchManagedMessageState(tx, {
      mailboxId: input.mailboxId,
      messageIds: appliedMessageIds,
      now,
      patch,
      userId: input.userId,
    });

    const committed = await appendManagedMailboxContentChange(tx, {
      changes: appliedRecords.map(({ id, threadId }) => ({
        kind: "message.labels",
        messageId: id,
        threadId,
      })),
      mailboxId: input.mailboxId,
    });
    const undoEffects =
      "mailboxState" in patch
        ? appliedRecords.flatMap((record): MailPlacementUndoEffect[] =>
            record.mailboxState === patch.mailboxState
              ? []
              : [
                  {
                    after: patch.mailboxState,
                    before: record.mailboxState,
                    id: record.id,
                    kind: "managed",
                    threadId: record.threadId,
                    updatedAt: now.toISOString(),
                  },
                ]
          )
        : [];
    return { committed, targets, undoEffects };
  });
  await publishMailboxChange(result.committed);
  return {
    revision: result.committed?.contentRevision ?? null,
    targets: result.targets,
    undoEffects: result.undoEffects,
  };
};

const updateManagedThreadState = async (input: {
  mailboxId: string;
  changes: { isRead: boolean } | { mailboxState: ManagedMailMailboxState };
  threadId: string;
  userId: string;
}) => {
  await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["manager", "responder"],
    userId: input.userId,
  });
  const {
    committed: change,
    records,
    customLabels,
  } = await db.transaction(async (tx) => {
    const lockedRecords = await tx
      .select({
        direction: managedMailMessage.direction,
        id: managedMailMessage.id,
        isRead: managedMailMessage.isRead,
        mailboxState: managedMailMessage.mailboxState,
      })
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.mailboxId, input.mailboxId),
          "mailboxState" in input.changes
            ? ne(managedMailMessage.mailboxState, "draft")
            : undefined,
          eq(managedMailMessage.threadId, input.threadId)
        )
      )
      .orderBy(asc(managedMailMessage.id))
      .for("update");
    if (lockedRecords.length === 0) {
      throw new ORPCError("NOT_FOUND", {
        message: "Message thread not found.",
      });
    }
    if ("mailboxState" in input.changes) {
      await supersedeLockedMailPlacement(tx, {
        mailboxId: input.mailboxId,
        provider: "managed",
        snoozeScope: "thread",
        threadIds: [input.threadId],
      });
    }
    await patchManagedMessageState(tx, {
      mailboxId: input.mailboxId,
      messageIds: lockedRecords.map(({ id }) => id),
      now: new Date(),
      patch: input.changes,
      userId: input.userId,
    });
    const committed = await appendManagedMailboxContentChange(tx, {
      changes: lockedRecords.map(({ id }) => ({
        kind: "message.labels",
        messageId: id,
        threadId: input.threadId,
      })),
      mailboxId: input.mailboxId,
    });
    const selectedCustomLabels = await tx
      .select({
        labelId: managedMailMessageLabel.labelId,
        messageId: managedMailMessageLabel.messageId,
      })
      .from(managedMailMessageLabel)
      .where(
        inArray(
          managedMailMessageLabel.messageId,
          lockedRecords.map((record) => record.id)
        )
      );
    return {
      committed,
      customLabels: selectedCustomLabels,
      records: lockedRecords,
    };
  });
  await publishMailboxChange(change);
  const labelIdsByMessageId = new Map<string, string[]>();
  for (const assignment of customLabels) {
    const labelIds = labelIdsByMessageId.get(assignment.messageId) ?? [];
    labelIds.push(assignment.labelId);
    labelIdsByMessageId.set(assignment.messageId, labelIds);
  }

  return {
    messages: records.map((record) => {
      const updated = { ...record, ...input.changes };
      return {
        id: record.id,
        isUnread: !updated.isRead,
        labelIds: getManagedMessageLabelIds(
          updated,
          labelIdsByMessageId.get(record.id) ?? []
        ),
      };
    }),
    threadId: input.threadId,
  };
};

export const setManagedMessageReadState = async (input: {
  mailboxId: string;
  messageId: string;
  read: boolean;
  userId: string;
}) =>
  await updateManagedMessageState({
    ...input,
    changes: { isRead: input.read },
  });

export const setManagedThreadReadState = async (input: {
  mailboxId: string;
  read: boolean;
  threadId: string;
  userId: string;
}) =>
  await updateManagedThreadState({ ...input, changes: { isRead: input.read } });

export const setManagedMessageMailboxState = async (input: {
  mailboxId: string;
  messageId: string;
  state: ManagedMailMailboxState;
  userId: string;
}) =>
  await updateManagedMessageState({
    ...input,
    changes: { mailboxState: input.state },
  });

export const setManagedThreadMailboxState = async (input: {
  mailboxId: string;
  state: ManagedMailMailboxState;
  threadId: string;
  userId: string;
}) =>
  await updateManagedThreadState({
    ...input,
    changes: { mailboxState: input.state },
  });

export const getManagedMessageDelivery = async (input: {
  mailboxId: string;
  messageId: string;
  userId: string;
}) => {
  const selectedMailbox = await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["reader", "responder", "manager"],
    userId: input.userId,
  });
  if (!selectedMailbox.organizationId) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Managed mailbox team is missing.",
    });
  }
  const [message] = await db
    .select({ providerMessageId: managedMailMessage.providerMessageId })
    .from(managedMailMessage)
    .where(
      and(
        eq(managedMailMessage.id, input.messageId),
        eq(managedMailMessage.mailboxId, input.mailboxId),
        eq(managedMailMessage.direction, "outbound")
      )
    )
    .limit(1);
  if (message === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Sent message not found." });
  }
  return await getOrganizationMailDelivery({
    organizationId: selectedMailbox.organizationId,
    providerMessageId: message.providerMessageId,
  });
};

export const listManagedMessageDeliveryStatuses = async (input: {
  mailboxId: string;
  messageIds: string[];
  userId: string;
}) => {
  if (input.messageIds.length === 0) {
    return {};
  }
  const selectedMailbox = await getAuthorizedManagedMailbox({
    mailboxId: input.mailboxId,
    requiredRoles: ["reader", "responder", "manager"],
    userId: input.userId,
  });
  if (!selectedMailbox.organizationId) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Managed mailbox team is missing.",
    });
  }

  const rows = await db
    .select({
      messageId: managedMailMessage.id,
      status: organizationMailDeliveryRecipient.status,
    })
    .from(managedMailMessage)
    .innerJoin(
      organizationMailDeliveryRecipient,
      and(
        eq(
          organizationMailDeliveryRecipient.providerMessageId,
          managedMailMessage.providerMessageId
        ),
        eq(
          organizationMailDeliveryRecipient.organizationId,
          selectedMailbox.organizationId
        )
      )
    )
    .where(
      and(
        eq(managedMailMessage.mailboxId, input.mailboxId),
        eq(managedMailMessage.direction, "outbound"),
        inArray(managedMailMessage.id, input.messageIds)
      )
    );

  return groupDeliveryStatusesByMessage(rows);
};
