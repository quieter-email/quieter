import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  mailPlacementOperation,
  mailSnooze,
  managedMailLabel,
  managedMailMessage,
  managedMailMessageLabel,
} from "@quieter/database/schema";
import type { BulkMailAction } from "@quieter/mail/bulk-jobs";
import { getMailSearchExpressionFilters } from "@quieter/mail/search-expression";
import {
  and,
  asc,
  eq,
  exists,
  gte,
  inArray,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { z } from "zod";

import { markBulkMailMessagesImportant } from "../mail-importance";
import { getAuthorizedManagedMailbox } from "../mailbox/access";
import { advanceManagedMailboxContentRevision } from "../managed-mail/changes";
import { deleteManagedMessages } from "../managed-mail/messages/permanent-deletion";
import {
  getManagedMessageCategoryCondition,
  patchManagedMessageState,
} from "../managed-mail/messages/service";
import { createManagedQueryCondition } from "../managed-mail/search/compiler";
import {
  normalizeManagedSearchValue,
  parseManagedSearchQuery,
} from "../managed-mail/search/normalization";
import { MAIL_SNOOZE_LIVE_STATUSES } from "../snooze/state";
import { isBulkMailQuarantine } from "./bulk-job-access";
import {
  getBulkMailActionLabelIds,
  getBulkMailSearch,
  protectsBulkMailPlacement,
} from "./bulk-job-provider-model";
import type {
  BulkMailProviderBatch,
  BulkMailProviderPage,
  BulkMailProviderPlan,
} from "./bulk-job-provider-model";
import { deferBulkMailboxRefresh } from "./bulk-mail-refresh";

const MANAGED_PAGE_SIZE = 250;
const queryBuilder = new QueryBuilder();

const cursorSchema = z.object({
  id: z.string().min(1).max(255),
  sentAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/u),
});

const activeStates = inArray(managedMailMessage.mailboxState, [
  "active",
  "done",
]);

const matchesLabel = (labelIds: string[]) =>
  exists(
    queryBuilder
      .select({ id: managedMailMessageLabel.id })
      .from(managedMailMessageLabel)
      .where(
        and(
          eq(managedMailMessageLabel.mailboxId, managedMailMessage.mailboxId),
          eq(managedMailMessageLabel.messageId, managedMailMessage.id),
          inArray(managedMailMessageLabel.labelId, labelIds)
        )
      )
  );

const getManagedBulkActionCondition = ({ action }: BulkMailProviderPlan) => {
  const incoming = eq(managedMailMessage.direction, "inbound");
  switch (action.kind) {
    case "done": {
      return and(incoming, eq(managedMailMessage.mailboxState, "active"));
    }
    case "return-to-inbox": {
      return and(incoming, eq(managedMailMessage.mailboxState, "done"));
    }
    case "move-spam": {
      return and(incoming, eq(managedMailMessage.mailboxState, "active"));
    }
    case "move-trash": {
      return activeStates;
    }
    case "delete-permanently":
    case "restore": {
      return inArray(managedMailMessage.mailboxState, ["spam", "trash"]);
    }
    case "mark-important": {
      return and(activeStates, incoming);
    }
    case "mark-read":
    case "mark-unread": {
      return and(
        activeStates,
        eq(managedMailMessage.isRead, action.kind === "mark-unread")
      );
    }
    case "add-labels": {
      return and(
        activeStates,
        or(
          ...getBulkMailActionLabelIds(action).map(
            (labelId) => sql`not ${matchesLabel([labelId])}`
          )
        )
      );
    }
    case "remove-labels": {
      return and(activeStates, matchesLabel(getBulkMailActionLabelIds(action)));
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
};

const getManagedBulkCondition = (
  input: BulkMailProviderPlan,
  phase: "plan" | "apply" = "plan"
) => {
  const {
    context: { mailboxId },
    scope,
    cutoffAt,
  } = input;
  const categoryCondition =
    scope.folder === "all"
      ? activeStates
      : (getManagedMessageCategoryCondition(scope.folder) ?? sql`false`);
  const usesSealedDoneMembership =
    phase === "apply" &&
    scope.folder === "done" &&
    input.action.kind === "return-to-inbox";
  return and(
    eq(managedMailMessage.mailboxId, mailboxId),
    usesSealedDoneMembership ? undefined : categoryCondition,
    getManagedBulkActionCondition(input),
    lt(managedMailMessage.createdAt, cutoffAt),
    lt(managedMailMessage.updatedAt, cutoffAt),
    scope.labelId === undefined ? undefined : matchesLabel([scope.labelId]),
    scope.excludedMessageIds.length === 0
      ? undefined
      : notInArray(managedMailMessage.id, scope.excludedMessageIds),
    createManagedQueryCondition(
      mailboxId,
      scope.query,
      parseManagedSearchQuery(scope.query),
      {
        now: cutoffAt,
      }
    ),
    protectsBulkMailPlacement(input.action) || scope.folder === "done"
      ? sql`not exists (
        select 1 from ${mailSnooze}
        where ${mailSnooze.mailboxId} = ${managedMailMessage.mailboxId}
          and ${mailSnooze.threadId} = ${managedMailMessage.threadId}
          and ${inArray(mailSnooze.status, MAIL_SNOOZE_LIVE_STATUSES)}
      )`
      : undefined,
    protectsBulkMailPlacement(input.action)
      ? sql`not exists (
        select 1 from ${mailPlacementOperation}
        where ${mailPlacementOperation.mailboxId} = ${managedMailMessage.mailboxId}
          and ${mailPlacementOperation.threadId} = ${managedMailMessage.threadId}
          and ${ne(mailPlacementOperation.status, "superseded")}
          and (${inArray(mailPlacementOperation.status, ["pending", "submitting"])} or
            ${gte(mailPlacementOperation.updatedAt, cutoffAt)})
      )`
      : undefined
  );
};

const authorizeManagedBulkMail = async (
  input: BulkMailProviderPlan,
  database: Pick<typeof db, "select"> = db
) => {
  const { context, scope } = input;
  const { emailAddress } = await getAuthorizedManagedMailbox(
    {
      ...context,
      requiredRoles: isBulkMailQuarantine(input.action)
        ? ["manager"]
        : ["manager", "responder"],
    },
    database
  );
  if (emailAddress.toLowerCase() !== context.emailAddress.toLowerCase()) {
    throw new ORPCError("FORBIDDEN", { message: "The mailbox has changed." });
  }
  const actionLabelIds = getBulkMailActionLabelIds(input.action);
  const labelFilters = getMailSearchExpressionFilters(getBulkMailSearch(input))
    .filter(({ type }) => type === "label")
    .map(({ value }) => normalizeManagedSearchValue(value));
  const labelIds =
    scope.labelId === undefined
      ? actionLabelIds
      : [...actionLabelIds, scope.labelId];
  if (labelIds.length === 0 && labelFilters.length === 0) {
    return;
  }
  const labels = await database
    .select({
      createdAt: managedMailLabel.createdAt,
      id: managedMailLabel.id,
      name: managedMailLabel.normalizedName,
      updatedAt: managedMailLabel.updatedAt,
    })
    .from(managedMailLabel)
    .where(
      and(
        eq(managedMailLabel.mailboxId, context.mailboxId),
        or(
          labelIds.length === 0
            ? undefined
            : inArray(managedMailLabel.id, labelIds),
          labelFilters.length === 0
            ? undefined
            : or(
                inArray(managedMailLabel.normalizedName, labelFilters),
                inArray(sql`lower(${managedMailLabel.id})`, labelFilters)
              )
        )
      )
    )
    .orderBy(asc(managedMailLabel.id))
    .for("share");
  if (
    labelIds.some(
      (id) =>
        !labels.some(
          (label) => label.id === id && label.createdAt < input.cutoffAt
        )
    ) ||
    labelFilters.some((value) => {
      const [label, duplicate] = labels.filter(
        (candidate) =>
          candidate.id.toLowerCase() === value || candidate.name === value
      );
      return (
        label === undefined ||
        duplicate !== undefined ||
        label.createdAt >= input.cutoffAt ||
        (label.id.toLowerCase() !== value && label.updatedAt >= input.cutoffAt)
      );
    })
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "One or more labels are unavailable.",
    });
  }
};

export const validateManagedBulkMailPlan = async (
  input: BulkMailProviderPlan
) => {
  getManagedBulkCondition(input);
  await authorizeManagedBulkMail(input);
};

export const planManagedBulkMailPage = async (
  input: BulkMailProviderPlan & { cursor: string | null }
): Promise<BulkMailProviderPage> => {
  await authorizeManagedBulkMail(input);
  let cursor: z.infer<typeof cursorSchema> | undefined;
  if (input.cursor !== null) {
    cursor = cursorSchema.parse(JSON.parse(input.cursor));
  }
  const rows = await db
    .select({
      id: managedMailMessage.id,
      sentAt: sql<string>`to_char(${managedMailMessage.sentAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
      threadId: managedMailMessage.threadId,
    })
    .from(managedMailMessage)
    .where(
      and(
        getManagedBulkCondition(input),
        cursor === undefined
          ? undefined
          : sql`(${managedMailMessage.sentAt}, ${managedMailMessage.id}) > (${cursor.sentAt}::timestamp, ${cursor.id})`
      )
    )
    .orderBy(asc(managedMailMessage.sentAt), asc(managedMailMessage.id))
    .limit(MANAGED_PAGE_SIZE + 1);
  const page = rows.slice(0, MANAGED_PAGE_SIZE);
  const last = page.at(-1);
  return {
    nextCursor:
      rows.length > MANAGED_PAGE_SIZE && last
        ? JSON.stringify({ id: last.id, sentAt: last.sentAt })
        : null,
    targets: page.map(({ id, threadId }) => ({ id, threadId })),
  };
};

const getManagedBulkPatch = (
  action: Exclude<
    BulkMailAction,
    { kind: "delete-permanently" | "mark-important" }
  >
): Parameters<typeof patchManagedMessageState>[1]["patch"] => {
  switch (action.kind) {
    case "done": {
      return { mailboxState: "done" };
    }
    case "restore":
    case "return-to-inbox": {
      return { mailboxState: "active" };
    }
    case "move-spam": {
      return { mailboxState: "spam" };
    }
    case "move-trash": {
      return { mailboxState: "trash" };
    }
    case "mark-read":
    case "mark-unread": {
      return { isRead: action.kind === "mark-read" };
    }
    case "add-labels": {
      return { addIds: getBulkMailActionLabelIds(action), removeIds: [] };
    }
    case "remove-labels": {
      return { addIds: [], removeIds: getBulkMailActionLabelIds(action) };
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
};

export const applyManagedBulkMailBatch = async (
  input: BulkMailProviderBatch
) => {
  const {
    action,
    context: { mailboxId, userId },
    targets,
  } = input;
  const targetById = new Map(targets.map((target) => [target.id, target]));
  const changed = await db.transaction(async (tx) => {
    await authorizeManagedBulkMail(input, tx);
    const targetCondition = and(
      eq(managedMailMessage.mailboxId, mailboxId),
      inArray(managedMailMessage.id, [...targetById.keys()])
    );
    await tx
      .select({ id: managedMailMessage.id })
      .from(managedMailMessage)
      .where(targetCondition)
      .orderBy(asc(managedMailMessage.id))
      .for("update");
    const records = await tx
      .select({
        id: managedMailMessage.id,
        threadId: managedMailMessage.threadId,
      })
      .from(managedMailMessage)
      .where(and(targetCondition, getManagedBulkCondition(input, "apply")));
    const eligible = records.filter(({ id, threadId }) => {
      const expected = targetById.get(id)?.threadId;
      return expected === undefined || expected === threadId;
    });
    if (eligible.length === 0) {
      return 0;
    }
    if (action.kind === "mark-important") {
      const { changed: marked } = await markBulkMailMessagesImportant(tx, {
        actorUserId: userId,
        beforeWrite: input.beforeWrite,
        cutoffAt: input.cutoffAt,
        mailboxId,
        targets: eligible,
      });
      return marked;
    }
    await input.beforeWrite(tx);
    const now = new Date();
    const messageIds = eligible.map(({ id }) => id);
    let changedCount = eligible.length;
    if (action.kind === "delete-permanently") {
      const deleted = await deleteManagedMessages(tx, {
        mailboxId,
        messageIds,
      });
      changedCount = deleted.length;
    } else {
      await patchManagedMessageState(tx, {
        mailboxId,
        messageIds,
        now,
        patch: getManagedBulkPatch(action),
        userId,
      });
    }
    await advanceManagedMailboxContentRevision(tx, {
      mailboxId,
      updatedAt: now,
    });
    await deferBulkMailboxRefresh(tx, mailboxId);
    return changedCount;
  });
  return {
    changed,
    failed: 0,
    skipped: targets.length - changed,
    uncertain: 0,
  };
};
