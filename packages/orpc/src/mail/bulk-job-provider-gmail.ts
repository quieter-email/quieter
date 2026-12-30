import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mailbox,
  mailPlacementOperation,
  mailSnooze,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  batchModifyMessages,
  getGmailBulkMessageState,
  getGmailCapturedSnapshot,
  getGmailPlacementMessages,
  getGmailTargetLabelState,
  GmailBackgroundQuotaDeferredError,
  getGmailProfile,
  isGmailRateLimitedError,
  isGmailServiceError,
  listGmailBulkCandidates,
  listGmailBulkChanges,
  listLabels,
  mutateGmailMessage,
  serializeGmailSearchExpression,
} from "@quieter/gmail";
import { bulkMailPlacementTargetsSchema } from "@quieter/mail/bulk-jobs";
import {
  getMailConversationFolder,
  isInboxPlacementMessage,
  isIncomingConversationMessage,
  isIncomingInboxMessage,
  MAILBOX_LABELS,
} from "@quieter/mail/messages";
import { parseAbsoluteDate, parseRelativeDate } from "@quieter/mail/search";
import type { MailSearchFilter } from "@quieter/mail/search";
import {
  getMailSearchExpressionFilters,
  parseMailSearchExpression,
} from "@quieter/mail/search-expression";
import type { MailSearchExpression } from "@quieter/mail/search-expression";
import { reportError } from "@quieter/observability";
import { and, eq, gte, inArray, ne, or } from "drizzle-orm";
import { z } from "zod";

import { runAuthorizedGmailMailbox } from "../gmail-mailbox-access";
import {
  getUncapturedGmailMessageIds,
  refreshGmailCapturedMessageMetadata,
  writeGmailCapturedMessage,
} from "../mail-capture";
import { markBulkMailMessagesImportant } from "../mail-importance";
import { MAIL_SNOOZE_LIVE_STATUSES } from "../snooze/state";
import {
  BulkMailWriteUnavailableError,
  getBulkMailActionLabelIds,
  getBulkMailSearch,
  protectsBulkMailPlacement,
} from "./bulk-job-provider-model";
import type {
  BulkMailBatchOutcome,
  BulkMailBatchResult,
  BulkMailProviderBatch,
  BulkMailProviderContext,
  BulkMailProviderPage,
  BulkMailProviderPlan,
  BulkMailTarget,
} from "./bulk-job-provider-model";
import { deferBulkMailboxRefresh } from "./bulk-mail-refresh";
import { isRejectedGmailWrite } from "./command-receipt";
import {
  getGmailMessagePlacement,
  resolvePlacementMessageIds,
} from "./placement-model";
import { unreviewedReceipt } from "./reconciled-receipts";

type GmailBulkState = { labelIds: string[]; receivedAt: number };
type GmailLocalCheck = (state: GmailBulkState) => boolean | undefined;
type GmailLabel = Awaited<ReturnType<typeof listLabels>>[number];
type GmailBulkMutation = BulkMailProviderBatch & {
  action: Exclude<BulkMailProviderPlan["action"], { kind: "mark-important" }>;
};

const gmailDateTypes = new Set(["after", "before", "newer_than", "older_than"]);
const historyIdSchema = z.string().regex(/^\d+$/u);
const gmailPageCursorSchema = z.object({
  pageToken: z.string().min(1).optional(),
  restarted: z.boolean().default(false),
});
const gmailPlacementLabels = new Set([
  "INBOX",
  "SPAM",
  "TRASH",
  "DRAFT",
  "SENT",
]);

const placementThreadsPerPage = 7;
export const gmailPlacementPlanQuota = 1 + placementThreadsPerPage * 40;

const usesOnlyGmailDates = (expression: MailSearchExpression | null): boolean =>
  expression === null ||
  (expression.type === "filter" &&
    gmailDateTypes.has(expression.filter.type)) ||
  (expression.type === "and" &&
    usesOnlyGmailDates(expression.left) &&
    usesOnlyGmailDates(expression.right));

export const isFastGmailBulkDone = ({ action, scope }: BulkMailProviderPlan) =>
  action.kind === "done" &&
  (scope.selection === "conversations" ||
    (scope.folder === "inbox" &&
      scope.labelId === undefined &&
      usesOnlyGmailDates(parseMailSearchExpression(scope.query))));

const verifyGmailAccount = async (
  accessToken: string,
  { emailAddress }: BulkMailProviderContext
) => {
  const profile = await getGmailProfile(accessToken);
  if (profile.emailAddress.toLowerCase() !== emailAddress.toLowerCase()) {
    throw new ORPCError("FORBIDDEN", { message: "The mailbox has changed." });
  }
  return profile;
};

export const getBulkMailGmailBaseline = async (
  context: BulkMailProviderContext
): Promise<string | null> => {
  if (context.provider !== "gmail") {
    return null;
  }
  return await runAuthorizedGmailMailbox(context, async (accessToken) => {
    const { historyId } = await verifyGmailAccount(accessToken, context);
    const baseline = historyIdSchema.safeParse(historyId);
    if (!baseline.success) {
      throw new ORPCError("CONFLICT", {
        message:
          "Mailbox changes could not be verified. Try preparing the bulk action again.",
      });
    }
    return baseline.data;
  });
};

const getGmailFolderLabelIds = ({
  action,
  scope,
}: BulkMailProviderPlan): string[] => [
  ...new Set([
    ...(scope.folder === "all" || scope.folder === "done"
      ? []
      : [MAILBOX_LABELS[scope.folder]]),
    ...(action.kind === "done" ? [MAILBOX_LABELS.inbox] : []),
    ...(scope.labelId === undefined ? [] : [scope.labelId]),
  ]),
];

const getGmailDate = (filter: MailSearchFilter, cutoffAt: Date) => {
  const date =
    filter.type === "older_than" || filter.type === "newer_than"
      ? parseRelativeDate(filter.value, cutoffAt)
      : parseAbsoluteDate(filter.value);
  if (date === null || date.getTime() < 0) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a valid date for this folder.",
    });
  }
  return date;
};

const getGmailUserLabel = (labels: GmailLabel[], value: string) => {
  const matches = labels.filter(
    ({ id, name }) => id === value || name.toLowerCase() === value.toLowerCase()
  );
  const [label] = matches;
  if (matches.length !== 1 || label.type !== "user") {
    throw new ORPCError("BAD_REQUEST", {
      message: "One or more labels are unavailable.",
    });
  }
  return label;
};

const compileGmailBulkExpression = (
  expression: MailSearchExpression,
  cutoffAt: Date,
  labels: GmailLabel[],
  negated = false
): {
  query: MailSearchExpression;
  check?: GmailLocalCheck;
} => {
  switch (expression.type) {
    case "and":
    case "or": {
      const left = compileGmailBulkExpression(
        expression.left,
        cutoffAt,
        labels,
        negated
      );
      const right = compileGmailBulkExpression(
        expression.right,
        cutoffAt,
        labels,
        negated
      );
      const query = { ...expression, left: left.query, right: right.query };
      if (left.check === undefined && right.check === undefined) {
        return { query };
      }
      const decisive = expression.type === "or";
      return {
        check: (state) => {
          const matchesLeft = left.check?.(state);
          const matchesRight = right.check?.(state);
          if (matchesLeft === decisive || matchesRight === decisive) {
            return decisive;
          }
          // Gmail checked provider-only terms when it returned the sealed target.
          return matchesLeft === matchesRight ? matchesLeft : undefined;
        },
        query,
      };
    }
    case "not": {
      const operand = compileGmailBulkExpression(
        expression.operand,
        cutoffAt,
        labels,
        !negated
      );
      const query = { ...expression, operand: operand.query };
      if (operand.check === undefined) {
        return { query };
      }
      return {
        check: (state) => {
          const matches = operand.check?.(state);
          return matches === undefined ? undefined : !matches;
        },
        query,
      };
    }
    case "filter": {
      const { filter } = expression;
      if (gmailDateTypes.has(filter.type)) {
        const date = getGmailDate(filter, cutoffAt).getTime();
        const before = filter.type === "before" || filter.type === "older_than";
        const type = before ? "before" : "after";
        // Keep the Gmail query within the exact date range after negation.
        const seconds =
          before === negated ? Math.ceil(date / 1000) : Math.floor(date / 1000);
        return {
          check: ({ receivedAt }) =>
            before ? receivedAt < date : receivedAt >= date,
          query: { ...expression, filter: { type, value: String(seconds) } },
        };
      }
      if (filter.type === "label") {
        const label = getGmailUserLabel(labels, filter.value);
        return {
          check: ({ labelIds }) => labelIds.includes(label.id),
          query: { ...expression, filter: { ...filter, value: label.name } },
        };
      }
      if (filter.type === "is") {
        const { value } = filter;
        const labelByState: Record<string, string> = {
          inbound: MAILBOX_LABELS.sent,
          inbox: MAILBOX_LABELS.inbox,
          outbound: MAILBOX_LABELS.sent,
          read: MAILBOX_LABELS.unread,
          sent: MAILBOX_LABELS.sent,
          spam: MAILBOX_LABELS.spam,
          trash: MAILBOX_LABELS.trash,
          unread: MAILBOX_LABELS.unread,
        };
        return {
          check: ({ labelIds }) =>
            labelIds.includes(labelByState[value]) !==
            (value === "inbound" || value === "read"),
          query: expression,
        };
      }
      return { query: expression };
    }
    case "text": {
      return { query: expression };
    }
    default: {
      const exhaustive: never = expression;
      return exhaustive;
    }
  }
};

const prepareGmailBulkSearch = async (
  accessToken: string,
  input: BulkMailProviderPlan
) => {
  const { action, cutoffAt, scope } = input;
  const expression = getBulkMailSearch(input);
  const labelFilters = getMailSearchExpressionFilters(expression).some(
    ({ type }) => type === "label"
  );
  const requiredLabelIds = [
    ...getBulkMailActionLabelIds(action),
    ...(scope.labelId === undefined ? [] : [scope.labelId]),
  ];
  const labels =
    labelFilters || requiredLabelIds.length > 0
      ? await listLabels(accessToken)
      : [];
  if (
    requiredLabelIds.some(
      (id) => !labels.some((label) => label.id === id && label.type === "user")
    )
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "One or more labels are unavailable.",
    });
  }
  const compiled =
    expression === null
      ? undefined
      : compileGmailBulkExpression(expression, cutoffAt, labels);
  const protectedFolders = scope.folder === "trash" ? [] : ["-in:trash"];
  if (scope.folder !== "spam" && scope.folder !== "trash") {
    protectedFolders.push("-in:spam");
  }
  const query = [
    ...(compiled === undefined
      ? []
      : [`(${serializeGmailSearchExpression(compiled.query)})`]),
    `before:${Math.floor(cutoffAt.getTime() / 1000)}`,
    "-in:drafts",
    ...protectedFolders,
    ...(scope.folder === "done" || action.kind === "return-to-inbox"
      ? ["-in:inbox"]
      : []),
    ...(scope.folder === "done" ||
    action.kind === "mark-important" ||
    action.kind === "move-spam" ||
    action.kind === "return-to-inbox"
      ? ["-in:sent"]
      : []),
    ...(action.kind === "mark-read" ? ["is:unread"] : []),
    ...(action.kind === "mark-unread" ? ["-is:unread"] : []),
  ].join(" ");
  return { check: compiled?.check, query };
};

const getGmailBulkBlockedThreads = async (
  { action, context, cutoffAt, scope }: BulkMailProviderPlan,
  targets: BulkMailTarget[],
  database: Pick<typeof db, "select"> = db
) => {
  if (!protectsBulkMailPlacement(action) && scope.folder !== "done") {
    return new Set<string>();
  }
  const ids = [
    ...new Set(
      targets.flatMap(({ threadId }) =>
        threadId === undefined ? [] : [threadId]
      )
    ),
  ];
  if (ids.length === 0) {
    return new Set<string>();
  }
  const blocked = await database
    .select({ threadId: mailSnooze.threadId })
    .from(mailSnooze)
    .where(
      and(
        eq(mailSnooze.mailboxId, context.mailboxId),
        inArray(mailSnooze.threadId, ids),
        inArray(mailSnooze.status, MAIL_SNOOZE_LIVE_STATUSES)
      )
    )
    .union(
      database
        .select({ threadId: mailPlacementOperation.threadId })
        .from(mailPlacementOperation)
        .where(
          and(
            eq(mailPlacementOperation.mailboxId, context.mailboxId),
            inArray(mailPlacementOperation.threadId, ids),
            ne(mailPlacementOperation.status, "superseded"),
            or(
              and(
                inArray(mailPlacementOperation.status, [
                  "pending",
                  "submitting",
                ]),
                serverEnv.QUIETER_DEPLOYMENT_ENV === "production"
                  ? unreviewedReceipt
                  : undefined
              ),
              gte(mailPlacementOperation.updatedAt, cutoffAt)
            )
          )
        )
    );
  return new Set(blocked.map(({ threadId }) => threadId));
};

const getGmailDoneMembers = async (
  accessToken: string,
  targets: BulkMailTarget[]
) => {
  const threadIds = [
    ...new Set(
      targets.flatMap(({ threadId }) =>
        threadId === undefined ? [] : [threadId]
      )
    ),
  ];
  const doneMembers = new Set<string>();
  for (const id of threadIds) {
    try {
      const { messages } = await getGmailTargetLabelState(accessToken, {
        id,
        target: "thread",
      });
      if (
        !messages.some(({ labelIds }) =>
          labelIds.includes(MAILBOX_LABELS.inbox)
        )
      ) {
        for (const message of messages) {
          doneMembers.add(message.id);
        }
      }
    } catch (error) {
      if (!isGmailServiceError(error) || error.status !== 404) {
        throw error;
      }
    }
  }
  return doneMembers;
};

export const validateGmailBulkMailPlan = async (
  input: BulkMailProviderPlan
) => {
  await runAuthorizedGmailMailbox(input.context, async (accessToken) => {
    await verifyGmailAccount(accessToken, input.context);
    await prepareGmailBulkSearch(accessToken, input);
  });
};

const planSelectedGmailPlacement = async (
  accessToken: string,
  input: BulkMailProviderPlan & { cursor: string | null }
): Promise<BulkMailProviderPage> => {
  const selection = bulkMailPlacementTargetsSchema.parse(
    JSON.parse(input.cursor ?? "null")
  );
  const page = selection.slice(0, placementThreadsPerPage);
  const remaining = selection.slice(placementThreadsPerPage);
  const threads = await getGmailPlacementMessages(
    accessToken,
    page.map(({ threadId }) => threadId),
    AbortSignal.timeout(15_000)
  );
  const done = input.action.kind === "done";
  let unavailable = 0;
  const targets = page.flatMap(({ messageIds, threadId }, index) => {
    const thread = threads[index];
    if (thread?.id !== threadId) {
      unavailable += new Set(messageIds).size;
      return [];
    }
    const messages = (thread.messages ?? []).map((message) => ({
      id: message.id,
      placement: getGmailMessagePlacement(message, done),
      receivedAt: Number(message.internalDate ?? Number.NaN),
      threadId: message.threadId,
    }));
    if (messages.some(({ receivedAt }) => !Number.isSafeInteger(receivedAt))) {
      unavailable += new Set(messageIds).size;
      return [];
    }
    const selected = resolvePlacementMessageIds({
      messages,
      placement: done ? "done" : "inbox",
      requestedMessageIds: messageIds,
      threadId,
    });
    if (selected === null) {
      unavailable += new Set(messageIds).size;
      return [];
    }
    const allowed = new Set(selected);
    return messages.flatMap(({ id, receivedAt }) =>
      allowed.has(id) && receivedAt < input.cutoffAt.getTime()
        ? [{ id, threadId }]
        : []
    );
  });
  return {
    nextCursor: remaining.length === 0 ? null : JSON.stringify(remaining),
    targets,
    unavailable,
  };
};

export const planGmailBulkMailPage = async (
  input: BulkMailProviderPlan & { cursor: string | null }
): Promise<BulkMailProviderPage> =>
  await runAuthorizedGmailMailbox(input.context, async (accessToken) => {
    const { historyId } = await verifyGmailAccount(accessToken, input.context);
    if (input.scope.selection === "conversations") {
      return await planSelectedGmailPlacement(accessToken, input);
    }
    if (
      input.cursor === null &&
      !historyIdSchema.safeParse(historyId).success
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "Mailbox changes could not be verified. Try preparing the bulk action again.",
      });
    }
    const { query } = await prepareGmailBulkSearch(accessToken, input);
    const { folder, excludedMessageIds } = input.scope;
    const cursor =
      input.cursor === null
        ? { restarted: false }
        : gmailPageCursorSchema.parse(JSON.parse(input.cursor));
    const { pageToken, restarted } = cursor;
    const page = await listGmailBulkCandidates(accessToken, {
      includeSpamTrash: folder === "spam" || folder === "trash",
      labelIds: getGmailFolderLabelIds(input),
      maxResults: folder === "done" ? 2 : 500,
      pageToken,
      query,
    }).catch((error: unknown) => {
      if (
        pageToken !== undefined &&
        !restarted &&
        isGmailServiceError(error) &&
        error.status === 400 &&
        /page.?token/iu.test(error.message)
      ) {
        return null;
      }
      throw error;
    });
    if (page === null) {
      return { nextCursor: JSON.stringify({ restarted: true }), targets: [] };
    }
    const { messages, nextPageToken } = page;
    const blocked = await getGmailBulkBlockedThreads(input, messages);
    const excluded = new Set(excludedMessageIds);
    const candidates = messages.filter(
      ({ id, threadId }) => !excluded.has(id) && !blocked.has(threadId)
    );
    const doneMembers =
      folder === "done"
        ? await getGmailDoneMembers(accessToken, candidates)
        : undefined;
    return {
      ...(input.cursor === null && historyId !== undefined
        ? { gmailHistoryId: historyId }
        : {}),
      nextCursor:
        nextPageToken === undefined
          ? null
          : JSON.stringify({ pageToken: nextPageToken, restarted }),
      targets:
        doneMembers === undefined
          ? candidates
          : candidates.filter(({ id }) => doneMembers.has(id)),
    };
  });

const getFastGmailConflictIds = async (
  accessToken: string,
  input: BulkMailProviderBatch,
  baseline: string,
  currentHistoryId: string | undefined
): Promise<Set<string> | null> => {
  if (currentHistoryId === baseline) {
    return new Set();
  }
  try {
    let pageToken: string | undefined;
    const conflicts = new Set<string>();
    const targetIds = new Set(input.targets.map(({ id }) => id));
    for (let index = 0; index < 5; index += 1) {
      const page = await listGmailBulkChanges(accessToken, baseline, pageToken);
      for (const record of page.history ?? []) {
        for (const entry of [
          ...(record.messagesAdded ?? []),
          ...(record.messagesDeleted ?? []),
        ]) {
          if (targetIds.has(entry.message.id)) {
            conflicts.add(entry.message.id);
          }
        }
        for (const entry of record.labelsAdded ?? []) {
          if (
            targetIds.has(entry.message.id) &&
            (!entry.labelIds ||
              entry.labelIds.some((id) => gmailPlacementLabels.has(id)))
          ) {
            conflicts.add(entry.message.id);
          }
        }
      }
      pageToken = page.nextPageToken;
      if (pageToken === undefined) {
        return historyIdSchema.safeParse(page.historyId).success
          ? conflicts
          : null;
      }
    }
    return null;
  } catch (error) {
    if (isGmailServiceError(error) && error.status === 404) {
      return null;
    }
    throw error;
  }
};

const matchesGmailBulkTarget = (
  input: BulkMailProviderPlan,
  state: GmailBulkState,
  check?: GmailLocalCheck
) => {
  const { labelIds, receivedAt } = state;
  const { action, scope, cutoffAt } = input;
  const folder = getMailConversationFolder({ labelIds });
  const active = folder === "active";
  const inbox = labelIds.includes(MAILBOX_LABELS.inbox);
  const incoming = isIncomingConversationMessage({ labelIds });
  if (
    !Number.isSafeInteger(receivedAt) ||
    receivedAt >= cutoffAt.getTime() ||
    !getGmailFolderLabelIds(input).every((id) => labelIds.includes(id)) ||
    check?.(state) === false
  ) {
    return false;
  }
  if (scope.folder === "spam" || scope.folder === "trash") {
    return action.kind === "restore" && folder === scope.folder;
  }
  if (!active || (scope.folder === "done" && (inbox || !incoming))) {
    return false;
  }
  switch (action.kind) {
    case "done": {
      return isInboxPlacementMessage({ labelIds });
    }
    case "return-to-inbox": {
      return incoming && !inbox;
    }
    case "mark-important": {
      return incoming;
    }
    case "mark-read":
    case "mark-unread": {
      return (
        labelIds.includes(MAILBOX_LABELS.unread) ===
        (action.kind === "mark-read")
      );
    }
    case "add-labels":
    case "remove-labels": {
      return getBulkMailActionLabelIds(action).some(
        (id) => labelIds.includes(id) === (action.kind === "remove-labels")
      );
    }
    case "move-spam": {
      return isIncomingInboxMessage({ labelIds });
    }
    case "move-trash": {
      return true;
    }
    case "delete-permanently":
    case "restore": {
      return false;
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
};

const getGmailBulkState = async (
  accessToken: string,
  target: BulkMailTarget,
  baseline: bigint,
  exact = false
) => {
  try {
    const state = await getGmailBulkMessageState(accessToken, target.id);
    const revision = historyIdSchema.safeParse(state.historyId);
    if (
      state.id !== target.id ||
      state.threadId !== target.threadId ||
      !revision.success ||
      (exact
        ? BigInt(revision.data) !== baseline
        : BigInt(revision.data) > baseline)
    ) {
      return null;
    }
    return {
      labelIds: state.labelIds ?? [],
      receivedAt: Number(state.internalDate ?? Number.NaN),
    };
  } catch (error) {
    if (isGmailServiceError(error) && error.status === 404) {
      return null;
    }
    throw error;
  }
};

const applyGmailBulkChanges = async (
  accessToken: string,
  { action, restoreHistoryId, scope }: GmailBulkMutation,
  ids: string[],
  signal: AbortSignal
): Promise<"changed" | "uncertain" | { restoreHistoryId: string }> => {
  switch (action.kind) {
    case "delete-permanently": {
      throw new Error("Gmail messages cannot be deleted permanently.");
    }
    case "move-trash": {
      const updated = await mutateGmailMessage(
        accessToken,
        ids[0],
        "trash",
        signal
      );
      return updated.labelIds.includes(MAILBOX_LABELS.trash)
        ? "changed"
        : "uncertain";
    }
    case "restore": {
      if (scope.folder === "trash" && restoreHistoryId === undefined) {
        const updated = await mutateGmailMessage(
          accessToken,
          ids[0],
          "untrash",
          signal
        );
        if (updated.labelIds.includes(MAILBOX_LABELS.trash)) {
          return "uncertain";
        }
        if (
          !updated.labelIds.includes(MAILBOX_LABELS.inbox) ||
          updated.labelIds.includes(MAILBOX_LABELS.spam)
        ) {
          const revision = historyIdSchema.safeParse(updated.historyId);
          return revision.success
            ? { restoreHistoryId: revision.data }
            : "uncertain";
        }
      } else {
        const restored = await mutateGmailMessage(
          accessToken,
          ids[0],
          {
            addLabelIds: [MAILBOX_LABELS.inbox],
            removeLabelIds: [MAILBOX_LABELS.spam],
          },
          signal
        );
        if (
          !restored.labelIds.includes(MAILBOX_LABELS.inbox) ||
          restored.labelIds.includes(MAILBOX_LABELS.trash) ||
          restored.labelIds.includes(MAILBOX_LABELS.spam)
        ) {
          return "uncertain";
        }
      }
      return "changed";
    }
    case "add-labels":
    case "done":
    case "mark-read":
    case "mark-unread":
    case "move-spam":
    case "remove-labels":
    case "return-to-inbox": {
      const changes = {
        "add-labels": { addLabelIds: getBulkMailActionLabelIds(action) },
        done: { removeLabelIds: [MAILBOX_LABELS.inbox] },
        "mark-read": { removeLabelIds: [MAILBOX_LABELS.unread] },
        "mark-unread": { addLabelIds: [MAILBOX_LABELS.unread] },
        "move-spam": {
          addLabelIds: [MAILBOX_LABELS.spam],
          removeLabelIds: [MAILBOX_LABELS.inbox],
        },
        "remove-labels": { removeLabelIds: getBulkMailActionLabelIds(action) },
        "return-to-inbox": { addLabelIds: [MAILBOX_LABELS.inbox] },
      }[action.kind];
      await batchModifyMessages(accessToken, ids, changes, signal);
      return "changed";
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
};

const writeGmailBulkBatch = async (
  accessToken: string,
  input: GmailBulkMutation,
  targets: BulkMailTarget[],
  processed: number
): Promise<BulkMailBatchResult> => {
  const { mailboxId } = input.context;
  const deadline = Math.min(input.leaseUntil.getTime(), Date.now() + 15_000);
  const signal = AbortSignal.timeout(Math.max(0, deadline - Date.now()));
  const result = {
    changed: 0,
    failed: 0,
    skipped: processed - targets.length,
    uncertain: 0,
  };
  let ids: string[] = [];
  let checkpoint: { restoreHistoryId: string } | undefined;

  const submit = async (tx?: DatabaseTransaction) => {
    const blocked =
      tx === undefined
        ? new Set<string>()
        : await getGmailBulkBlockedThreads(input, targets, tx);
    ids = targets.flatMap(({ id, threadId }) =>
      threadId !== undefined && !blocked.has(threadId) ? [id] : []
    );
    result.skipped = processed - ids.length;
    if (ids.length === 0) {
      if (input.restoreHistoryId !== undefined) {
        result.skipped -= 1;
        result.uncertain = 1;
      }
      return;
    }
    await input.beforeWrite(tx, processed);
    if (Date.now() >= deadline) {
      throw new BulkMailWriteUnavailableError(
        "The bulk action write deadline elapsed."
      );
    }
    try {
      const outcome = await applyGmailBulkChanges(
        accessToken,
        input,
        ids,
        signal
      );
      if (outcome === "changed") {
        result.changed = ids.length;
      } else if (outcome === "uncertain") {
        result.uncertain = ids.length;
      } else {
        checkpoint = outcome;
      }
    } catch (error) {
      if (
        error instanceof GmailBackgroundQuotaDeferredError ||
        (isGmailRateLimitedError(error) && error.status < 500) ||
        (isGmailServiceError(error) && error.status === 401)
      ) {
        throw error;
      }
      if (
        isGmailServiceError(error) &&
        error.status === 404 &&
        ids.length === 1 &&
        input.restoreHistoryId === undefined
      ) {
        result.skipped += 1;
      } else if (
        isRejectedGmailWrite(error) &&
        input.restoreHistoryId === undefined
      ) {
        result.failed = ids.length;
      } else {
        result.uncertain = ids.length;
        reportError(error, { operation: "bulk-mail-gmail-write" });
      }
    }
  };

  try {
    if (protectsBulkMailPlacement(input.action)) {
      // Keep the write marker durable even if the Gmail response is lost.
      await input.beforeWrite(undefined, processed);
      await db.transaction(async (tx) => {
        await tx
          .select({ id: mailbox.id })
          .from(mailbox)
          .where(eq(mailbox.id, mailboxId))
          .for("no key update");
        await submit(tx);
      });
    } else {
      await submit();
    }
  } finally {
    if (
      result.changed > 0 ||
      result.uncertain > 0 ||
      checkpoint !== undefined
    ) {
      if (!isFastGmailBulkDone(input)) {
        try {
          await refreshGmailCapturedMessageMetadata({
            accessToken,
            bulkRefresh: "defer",
            mailboxId,
            messageIds: ids,
            signal: AbortSignal.timeout(15_000),
          });
        } catch (error) {
          if (!(error instanceof GmailBackgroundQuotaDeferredError)) {
            reportError(error, {
              operation: "bulk-mail-gmail-captured-metadata",
            });
          }
        }
      }
      try {
        await db.transaction(async (tx) => {
          await deferBulkMailboxRefresh(tx, mailboxId);
        });
      } catch (error) {
        reportError(error, { operation: "bulk-mail-gmail-reconcile" });
      }
    }
  }
  return checkpoint ?? result;
};

const restoreGmailBulkInbox = async (
  accessToken: string,
  input: GmailBulkMutation,
  revision: string
): Promise<BulkMailBatchResult> => {
  const [target] = input.targets;
  const checkpoint = historyIdSchema.parse(revision);
  const state = await getGmailBulkState(
    accessToken,
    target,
    BigInt(checkpoint),
    true
  );
  if (state === null || state.labelIds.includes(MAILBOX_LABELS.trash)) {
    return { changed: 0, failed: 0, skipped: 0, uncertain: 1 };
  }
  return await writeGmailBulkBatch(accessToken, input, [target], 1);
};

const markGmailBulkMessagesImportant = async (
  accessToken: string,
  input: BulkMailProviderBatch & {
    baselineRevision: bigint;
    check?: GmailLocalCheck;
    eligible: BulkMailTarget[];
  }
): Promise<BulkMailBatchOutcome> => {
  const { baselineRevision, check, context, eligible } = input;
  const uncaptured = new Set(
    await getUncapturedGmailMessageIds(
      context.mailboxId,
      eligible.map(({ id }) => id)
    )
  );
  const available: BulkMailTarget[] = [];
  for (const target of eligible) {
    if (uncaptured.has(target.id)) {
      try {
        const snapshot = await getGmailCapturedSnapshot(accessToken, target.id);
        const revision = historyIdSchema.safeParse(snapshot.providerRevision);
        if (
          snapshot.id !== target.id ||
          snapshot.threadId !== target.threadId ||
          !revision.success ||
          BigInt(revision.data) > baselineRevision ||
          !matchesGmailBulkTarget(
            input,
            {
              labelIds: snapshot.labelIds,
              receivedAt: Number(snapshot.internalDate),
            },
            check
          )
        ) {
          continue;
        }
        await writeGmailCapturedMessage({
          bulkRefresh: "defer",
          mailboxId: context.mailboxId,
          snapshot,
          source: "on_demand",
        });
      } catch (error) {
        if (isGmailServiceError(error) && error.status === 404) {
          continue;
        }
        throw error;
      }
    }
    available.push(target);
  }
  const { changed } =
    available.length === 0
      ? { changed: 0 }
      : await db.transaction(
          async (tx) =>
            await markBulkMailMessagesImportant(tx, {
              actorUserId: context.userId,
              beforeWrite: input.beforeWrite,
              cutoffAt: input.cutoffAt,
              mailboxId: context.mailboxId,
              targets: available,
            })
        );
  return {
    changed,
    failed: 0,
    skipped: input.targets.length - changed,
    uncertain: 0,
  };
};

export const applyGmailBulkMailBatch = async (
  input: BulkMailProviderBatch
): Promise<BulkMailBatchResult> =>
  await runAuthorizedGmailMailbox(
    { ...input.context, retryUnauthorized: false },
    async (accessToken) => {
      const { historyId } = await verifyGmailAccount(
        accessToken,
        input.context
      );
      const { action, restoreHistoryId } = input;
      if (action.kind === "restore" && restoreHistoryId !== undefined) {
        return await restoreGmailBulkInbox(
          accessToken,
          { ...input, action },
          restoreHistoryId
        );
      }
      const { check } = await prepareGmailBulkSearch(accessToken, input);
      const baseline = historyIdSchema.safeParse(input.gmailHistoryId);
      if (!baseline.success) {
        throw new ORPCError("CONFLICT", {
          message:
            "Mailbox changes could not be verified. Prepare a new bulk action.",
        });
      }
      const baselineRevision = BigInt(baseline.data);
      const canUseFastHistory = isFastGmailBulkDone(input);
      const conflicts = canUseFastHistory
        ? await getFastGmailConflictIds(
            accessToken,
            input,
            baseline.data,
            historyId
          )
        : null;
      const fast = conflicts !== null;
      const targets =
        canUseFastHistory && !fast ? input.targets.slice(0, 3) : input.targets;
      const excluded = new Set(input.scope.excludedMessageIds);
      const candidates = targets.filter(
        ({ id, threadId }) =>
          threadId !== undefined &&
          !excluded.has(id) &&
          conflicts?.has(id) !== true
      );
      // Returning one sealed message changes the entire thread's folder.
      const doneMembers =
        input.scope.folder === "done" && input.action.kind !== "return-to-inbox"
          ? await getGmailDoneMembers(accessToken, candidates)
          : undefined;
      const eligible: BulkMailTarget[] = [];
      for (const target of candidates) {
        if (doneMembers !== undefined && !doneMembers.has(target.id)) {
          continue;
        }
        if (fast) {
          eligible.push(target);
          continue;
        }
        const state = await getGmailBulkState(
          accessToken,
          target,
          baselineRevision
        );
        if (state !== null && matchesGmailBulkTarget(input, state, check)) {
          eligible.push(target);
        }
      }
      const blocked = await getGmailBulkBlockedThreads(input, eligible);
      const ready = eligible.filter(
        ({ threadId }) => threadId !== undefined && !blocked.has(threadId)
      );
      if (action.kind === "mark-important") {
        return await markGmailBulkMessagesImportant(accessToken, {
          ...input,
          baselineRevision,
          check,
          eligible: ready,
        });
      }
      if (ready.length === 0) {
        return { changed: 0, failed: 0, skipped: targets.length, uncertain: 0 };
      }
      return await writeGmailBulkBatch(
        accessToken,
        { ...input, action },
        ready,
        targets.length
      );
    }
  );
