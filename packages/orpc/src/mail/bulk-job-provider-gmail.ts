import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailPlacementOperation, mailSnooze } from "@quieter/database/schema";
import {
  batchModifyMessages,
  getGmailBulkMessageState,
  getGmailCapturedSnapshot,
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
import {
  getMailConversationFolder,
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
  writeGmailCapturedMessage,
} from "../mail-capture";
import { markBulkMailMessagesImportant } from "../mail-importance";
import { appendMailboxChange, publishMailboxChange } from "../mailbox-changes";
import { MAIL_SNOOZE_LIVE_STATUSES } from "../snooze/state";
import {
  getBulkMailActionLabelIds,
  getBulkMailSearch,
  protectsBulkMailPlacement,
} from "./bulk-job-provider-model";
import type {
  BulkMailBatchOutcome,
  BulkMailProviderBatch,
  BulkMailProviderContext,
  BulkMailProviderPage,
  BulkMailProviderPlan,
  BulkMailTarget,
} from "./bulk-job-provider-model";
import { isRejectedGmailWrite } from "./command-receipt";

type GmailBulkState = { labelIds: string[]; receivedAt: number };
type GmailLocalCheck = (state: GmailBulkState) => boolean;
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

const usesOnlyGmailDates = (expression: MailSearchExpression | null): boolean =>
  expression === null ||
  (expression.type === "filter" &&
    gmailDateTypes.has(expression.filter.type)) ||
  (expression.type === "and" &&
    usesOnlyGmailDates(expression.left) &&
    usesOnlyGmailDates(expression.right));

export const isFastGmailBulkDone = ({ action, scope }: BulkMailProviderPlan) =>
  action.kind === "done" &&
  scope.folder === "inbox" &&
  scope.labelId === undefined &&
  usesOnlyGmailDates(parseMailSearchExpression(scope.query));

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
  labels: GmailLabel[]
): {
  query: MailSearchExpression;
  check?: GmailLocalCheck;
  complete: boolean;
} => {
  switch (expression.type) {
    case "and":
    case "or": {
      const left = compileGmailBulkExpression(
        expression.left,
        cutoffAt,
        labels
      );
      const right = compileGmailBulkExpression(
        expression.right,
        cutoffAt,
        labels
      );
      const query = { ...expression, left: left.query, right: right.query };
      if (expression.type === "and") {
        return {
          ...(left.check === undefined && right.check === undefined
            ? {}
            : {
                check: (state: GmailBulkState) =>
                  (left.check?.(state) ?? true) &&
                  (right.check?.(state) ?? true),
              }),
          complete: left.complete && right.complete,
          query,
        };
      }
      if (!left.complete || !right.complete) {
        if (left.check !== undefined || right.check !== undefined) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Use separate groups for message text and mailbox state.",
          });
        }
        return { complete: false, query };
      }
      return {
        check: (state) =>
          left.check?.(state) === true || right.check?.(state) === true,
        complete: true,
        query,
      };
    }
    case "not": {
      const operand = compileGmailBulkExpression(
        expression.operand,
        cutoffAt,
        labels
      );
      const query = { ...expression, operand: operand.query };
      if (operand.check === undefined) {
        return { complete: false, query };
      }
      if (!operand.complete) {
        throw new ORPCError("BAD_REQUEST", {
          message:
            "Use separate exclusions for message text and mailbox state.",
        });
      }
      return {
        check: (state) => operand.check?.(state) === false,
        complete: true,
        query,
      };
    }
    case "filter": {
      const { filter } = expression;
      if (gmailDateTypes.has(filter.type)) {
        const date = getGmailDate(filter, cutoffAt).getTime();
        const before = filter.type === "before" || filter.type === "older_than";
        const type = before ? "before" : "after";
        const seconds = before
          ? Math.floor(date / 1000)
          : Math.ceil(date / 1000);
        return {
          check: ({ receivedAt }) =>
            before ? receivedAt < date : receivedAt >= date,
          complete: true,
          query: { ...expression, filter: { type, value: String(seconds) } },
        };
      }
      if (filter.type === "label") {
        const label = getGmailUserLabel(labels, filter.value);
        return {
          check: ({ labelIds }) => labelIds.includes(label.id),
          complete: true,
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
          complete: true,
          query: expression,
        };
      }
      return { complete: false, query: expression };
    }
    case "text": {
      return { complete: false, query: expression };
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
    action.kind === "done" ||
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
  targets: BulkMailTarget[]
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
  const blocked = await db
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
      db
        .select({ threadId: mailPlacementOperation.threadId })
        .from(mailPlacementOperation)
        .where(
          and(
            eq(mailPlacementOperation.mailboxId, context.mailboxId),
            inArray(mailPlacementOperation.threadId, ids),
            ne(mailPlacementOperation.status, "superseded"),
            or(
              inArray(mailPlacementOperation.status, ["pending", "submitting"]),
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

export const planGmailBulkMailPage = async (
  input: BulkMailProviderPlan & { cursor: string | null }
): Promise<BulkMailProviderPage> =>
  await runAuthorizedGmailMailbox(input.context, async (accessToken) => {
    const { historyId } = await verifyGmailAccount(accessToken, input.context);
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
      return isIncomingInboxMessage({ labelIds });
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
  baseline: bigint
) => {
  try {
    const state = await getGmailBulkMessageState(accessToken, target.id);
    const revision = historyIdSchema.safeParse(state.historyId);
    if (
      state.id !== target.id ||
      state.threadId !== target.threadId ||
      !revision.success ||
      BigInt(revision.data) > baseline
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
  { action, scope }: Pick<GmailBulkMutation, "action" | "scope">,
  ids: string[]
): Promise<"changed" | "uncertain" | "restore-inbox"> => {
  switch (action.kind) {
    case "move-trash": {
      const updated = await mutateGmailMessage(accessToken, ids[0], "trash");
      return updated.labelIds.includes(MAILBOX_LABELS.trash)
        ? "changed"
        : "uncertain";
    }
    case "restore": {
      if (scope.folder === "trash") {
        const updated = await mutateGmailMessage(
          accessToken,
          ids[0],
          "untrash"
        );
        if (updated.labelIds.includes(MAILBOX_LABELS.trash)) {
          return "uncertain";
        }
        if (
          !updated.labelIds.includes(MAILBOX_LABELS.inbox) ||
          updated.labelIds.includes(MAILBOX_LABELS.spam)
        ) {
          return "restore-inbox";
        }
      } else {
        await batchModifyMessages(accessToken, ids, {
          addLabelIds: [MAILBOX_LABELS.inbox],
          removeLabelIds: [MAILBOX_LABELS.spam],
        });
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
      await batchModifyMessages(accessToken, ids, changes);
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
  ids: string[],
  result: BulkMailBatchOutcome
) => {
  await input.beforeWrite();
  try {
    const outcome = await applyGmailBulkChanges(accessToken, input, ids).catch(
      (error: unknown) => {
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
          ids.length === 1
        ) {
          result.skipped += 1;
        } else if (isRejectedGmailWrite(error)) {
          result.failed = ids.length;
        } else {
          result.uncertain = ids.length;
          reportError(error, { operation: "bulk-mail-gmail-write" });
        }
      }
    );
    if (outcome === "changed") {
      result.changed = ids.length;
    } else if (outcome === "uncertain") {
      result.uncertain = ids.length;
    } else if (outcome === "restore-inbox") {
      result.uncertain = ids.length;
      await input.beforeWrite();
      try {
        const restored = await mutateGmailMessage(accessToken, ids[0], {
          addLabelIds: [MAILBOX_LABELS.inbox],
          removeLabelIds: [MAILBOX_LABELS.spam],
        });
        if (
          restored.labelIds.includes(MAILBOX_LABELS.inbox) &&
          !restored.labelIds.includes(MAILBOX_LABELS.trash) &&
          !restored.labelIds.includes(MAILBOX_LABELS.spam)
        ) {
          result.changed = ids.length;
          result.uncertain = 0;
        }
      } catch (error) {
        reportError(error, { operation: "bulk-mail-gmail-restore-inbox" });
      }
    }
  } finally {
    if (result.changed > 0 || result.uncertain > 0) {
      try {
        const committed = await db.transaction(
          async (tx) =>
            await appendMailboxChange(tx, {
              changes: [{ kind: "mailbox.reconcile" }],
              mailboxId: input.context.mailboxId,
            })
        );
        await publishMailboxChange(committed);
      } catch (error) {
        reportError(error, { operation: "bulk-mail-gmail-reconcile" });
      }
    }
  }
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
  const { changed, change } =
    available.length === 0
      ? { change: null, changed: 0 }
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
  await publishMailboxChange(change);
  return {
    changed,
    failed: 0,
    skipped: input.targets.length - changed,
    uncertain: 0,
  };
};

export const applyGmailBulkMailBatch = async (
  input: BulkMailProviderBatch
): Promise<BulkMailBatchOutcome> =>
  await runAuthorizedGmailMailbox(
    { ...input.context, retryUnauthorized: false },
    async (accessToken) => {
      const { historyId } = await verifyGmailAccount(
        accessToken,
        input.context
      );
      const { check } = await prepareGmailBulkSearch(accessToken, input);
      const baseline = historyIdSchema.safeParse(input.gmailHistoryId);
      if (!baseline.success) {
        throw new ORPCError("CONFLICT", {
          message:
            "Mailbox changes could not be verified. Prepare a new bulk action.",
        });
      }
      const baselineRevision = BigInt(baseline.data);
      const fast = isFastGmailBulkDone(input);
      const conflicts = fast
        ? await getFastGmailConflictIds(
            accessToken,
            input,
            baseline.data,
            historyId
          )
        : null;
      if (fast && conflicts === null) {
        throw new ORPCError("CONFLICT", {
          message:
            "Mailbox changes could not be verified. Prepare a new bulk action.",
        });
      }
      const excluded = new Set(input.scope.excludedMessageIds);
      const candidates = input.targets.filter(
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
      const { action } = input;
      if (action.kind === "mark-important") {
        return await markGmailBulkMessagesImportant(accessToken, {
          ...input,
          baselineRevision,
          check,
          eligible: ready,
        });
      }
      const ids = ready.map(({ id }) => id);
      const result = {
        changed: 0,
        failed: 0,
        skipped: input.targets.length - ids.length,
        uncertain: 0,
      };
      if (ids.length > 0) {
        await writeGmailBulkBatch(
          accessToken,
          { ...input, action },
          ids,
          result
        );
      }
      return result;
    }
  );
