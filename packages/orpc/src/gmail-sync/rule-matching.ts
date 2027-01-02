import type { DatabaseExecutor } from "@quieter/database/client";
import { gmailCapturedMessage, gmailRuleRun } from "@quieter/database/schema";
import {
  createRenderedMailBodyText,
  readCapturedLabelIds,
} from "@quieter/mail/capture";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import type { ManagedMailboxRuleDefinition } from "@quieter/mail/mailbox-organization";
import { decodeMimeHeaderValue } from "@quieter/mail/message-content";
import {
  getMailConversationFolder,
  MAILBOX_LABELS,
} from "@quieter/mail/messages";
import { and, asc, eq, exists, gt, isNull, lte, sql } from "drizzle-orm";

import { matchesManagedMailRule } from "../managed-mail/search/evaluator";
import {
  createManagedMessageSearchText,
  normalizeManagedSearchValue,
} from "../managed-mail/search/normalization";

const PAGE_SIZE = 50;
const SAMPLE_SIZE = 5;

type GmailRuleInput = {
  definition: ManagedMailboxRuleDefinition;
  now: Date;
  htmlText?: string | null;
  resuming?: boolean;
  snapshot: CapturedMailSnapshot;
};

const ruleNeedsBody = (definition: ManagedMailboxRuleDefinition) =>
  [definition, ...(definition.conditionGroups ?? [])].some(
    ({ search }) =>
      search.text.length > 0 ||
      search.filters.some((filter) => filter.type === "content")
  );

const matchGmailRule = ({
  definition,
  now,
  snapshot,
  htmlText,
  resuming,
}: GmailRuleInput) => {
  const labelIds = readCapturedLabelIds(snapshot.labelIds);
  const folder = getMailConversationFolder({ labelIds });
  if (folder === undefined || labelIds.includes(MAILBOX_LABELS.sent)) {
    return null;
  }

  const header = (name: string) =>
    decodeMimeHeaderValue(
      snapshot.headers.find((item) => item.name.toLowerCase() === name)?.value
    ) ?? null;
  const from = header("from") ?? "";
  const subject = header("subject");
  const receivedAt = new Date(Number(snapshot.internalDate));
  const date =
    snapshot.internalDate && Number.isFinite(receivedAt.getTime())
      ? receivedAt
      : now;
  const sample = {
    date,
    from,
    id: snapshot.id,
    subject,
    threadId: snapshot.threadId,
  };
  if (resuming === true) {
    return sample;
  }
  const needsBody = ruleNeedsBody(definition);
  const renderedBodyText =
    needsBody && snapshot.bodyHtml
      ? createRenderedMailBodyText(snapshot.bodyHtml)
      : (htmlText ?? null);
  const matched = matchesManagedMailRule({
    attachments: snapshot.attachments.map(({ fileName }) => ({
      normalizedFileName: normalizeManagedSearchValue(fileName),
    })),
    conditionGroups: definition.conditionGroups,
    customLabelIds: labelIds,
    matchMode: definition.matchMode,
    message: {
      analysis: null,
      bcc: header("bcc"),
      bodyText: snapshot.bodyText,
      cc: header("cc"),
      direction: "inbound",
      from,
      headers: snapshot.headers,
      isRead: !labelIds.includes(MAILBOX_LABELS.unread),
      mailboxState:
        folder === "active" && !labelIds.includes(MAILBOX_LABELS.inbox)
          ? "done"
          : folder,
      renderedBodyText,
      searchText: needsBody
        ? createManagedMessageSearchText({
            bodyText: snapshot.bodyText,
            renderedBodyText,
            subject,
          })
        : "",
      sentAt: date,
      subject,
      to: header("to"),
    },
    now,
    search: definition.search,
  });
  return matched ? sample : null;
};

export const matchesGmailRule = (input: GmailRuleInput): boolean =>
  matchGmailRule(input) !== null;

export const getGmailRulePage = async (
  database: DatabaseExecutor,
  mailboxId: string,
  definition: ManagedMailboxRuleDefinition,
  now: Date,
  cursor?: string | null,
  backfillId?: string
) => {
  const { snapshot } = gmailCapturedMessage;
  const includeBody = ruleNeedsBody(definition);
  const rows = await database
    .select({
      bodySearchText: includeBody
        ? gmailCapturedMessage.bodySearchText
        : sql<null>`null`,
      htmlText: includeBody
        ? sql<string | null>`${gmailCapturedMessage.analysis}->>'htmlText'`
        : sql<null>`null`,
      messageId: gmailCapturedMessage.messageId,
      resuming: backfillId
        ? exists(
            database
              .select({ id: gmailRuleRun.id })
              .from(gmailRuleRun)
              .where(
                and(
                  eq(gmailRuleRun.mailboxId, mailboxId),
                  eq(gmailRuleRun.messageId, gmailCapturedMessage.messageId),
                  eq(gmailRuleRun.backfillId, backfillId)
                )
              )
          )
        : sql<boolean>`false`,
      snapshot: includeBody
        ? snapshot
        : sql<
            typeof gmailCapturedMessage.$inferSelect.snapshot
          >`${snapshot} - array['bodyHtml','bodyText']`,
    })
    .from(gmailCapturedMessage)
    .where(
      and(
        eq(gmailCapturedMessage.mailboxId, mailboxId),
        isNull(gmailCapturedMessage.deletedAt),
        lte(gmailCapturedMessage.capturedAt, now),
        cursor ? gt(gmailCapturedMessage.messageId, cursor) : undefined,
        sql`not ((case when jsonb_typeof(${snapshot}->'labelIds') = 'string'
          and pg_input_is_valid(${snapshot}->>'labelIds','jsonb') then (${snapshot}->>'labelIds')::jsonb
          else ${snapshot}->'labelIds' end) ?| array['SENT', 'DRAFT'])`
      )
    )
    .orderBy(asc(gmailCapturedMessage.messageId))
    .limit(PAGE_SIZE);
  return rows.map((row) => {
    if (row.snapshot === null) {
      throw new Error("Missing Gmail snapshot for a captured message.");
    }
    return {
      htmlText: row.htmlText,
      resuming: row.resuming === true,
      snapshot: {
        ...row.snapshot,
        bodyHtml: row.snapshot.bodyHtml ?? null,
        bodyText: row.bodySearchText ?? row.snapshot.bodyText ?? null,
        id: row.messageId,
        labelIds: readCapturedLabelIds(row.snapshot.labelIds),
      },
    };
  });
};

export const getGmailRulePreview = async (
  database: DatabaseExecutor,
  mailboxId: string,
  definition: ManagedMailboxRuleDefinition,
  now: Date,
  cursor?: string | null,
  retryBackfillId?: string
) => {
  const samples: NonNullable<ReturnType<typeof matchGmailRule>>[] = [];
  const threadIds = new Set<string>();
  let count = 0;
  let after = cursor;
  while (true) {
    const page = await getGmailRulePage(
      database,
      mailboxId,
      definition,
      now,
      after,
      retryBackfillId
    );
    for (const entry of page) {
      const match = matchGmailRule({ definition, now, ...entry });
      if (match === null) {
        continue;
      }
      count += 1;
      threadIds.add(match.threadId);
      samples.push(match);
      samples.sort((a, b) => b.date.getTime() - a.date.getTime());
      if (samples.length > SAMPLE_SIZE) {
        samples.pop();
      }
    }
    if (page.length < PAGE_SIZE) {
      break;
    }
    after = page.at(-1)?.snapshot.id;
  }
  const actions = definition.actions ?? [];
  return {
    actions,
    count,
    estimatedEffectCount:
      count *
      actions.filter((action) => action.kind !== "stop-processing").length,
    estimatedForwardCount:
      count * actions.filter((action) => action.kind === "forward").length,
    samples,
    syncedOnly: true,
    threadCount: threadIds.size,
  };
};
