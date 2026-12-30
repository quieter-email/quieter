import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  gmailAutoLabelEvent,
  gmailCapturedMessage,
  gmailMessageWork,
  mailMessageImportance,
  managedMailMessage,
} from "@quieter/database/schema";
import type { MailHistoryFeature } from "@quieter/database/schema";
import {
  getGmailCapturedSnapshot,
  isGmailServiceError,
  listGmailMessageIds,
} from "@quieter/gmail";
import { OLDER_MAIL_MAX_EMAILS as maxMessages } from "@quieter/mail/search";
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { runAuthorizedGmailMailbox } from "./gmail-mailbox-access";
import { writeGmailCapturedMessage } from "./mail-capture";
import { assertAccessibleMailbox } from "./mailbox/service";
import {
  semanticGmailMessageTimeMs,
  semanticSourceIndexed,
  semanticSourceQuery,
  starterMessageIds,
} from "./semantic-search-sources";

type MailScope = {
  mailboxId: string;
  userId: string;
  provider: "managed" | "gmail";
};

type Selection = MailScope & {
  before: Date;
  days: 7 | 30 | 90;
  features: MailHistoryFeature[];
};

const dayMs = 86_400_000;
const arrivalGraceMs = 5 * 60_000;
const volumeDays = 90;

const assertMailbox = async (input: MailScope) => {
  const box = await assertAccessibleMailbox(input);
  if (box.provider !== input.provider) {
    throw new ORPCError("NOT_FOUND");
  }
};

const managedVisible = (mailboxId: string) =>
  and(
    eq(managedMailMessage.mailboxId, mailboxId),
    inArray(managedMailMessage.mailboxState, ["active", "done"])
  );

const gmailVisible = (mailboxId: string) =>
  and(
    eq(gmailCapturedMessage.mailboxId, mailboxId),
    isNull(gmailCapturedMessage.deletedAt),
    sql`not (coalesce(${gmailCapturedMessage.snapshot}->'labelIds', '[]'::jsonb) ?| array['DRAFT', 'SPAM', 'TRASH'])`
  );

const retainedVolume = async (input: MailScope & { before: Date }) => {
  const from = input.before.getTime() - volumeDays * dayMs;
  const messages =
    input.provider === "gmail"
      ? db
          .select({ stamp: semanticGmailMessageTimeMs.as("stamp") })
          .from(gmailCapturedMessage)
          .where(
            and(
              gmailVisible(input.mailboxId),
              sql`${semanticGmailMessageTimeMs} >= ${from} and ${semanticGmailMessageTimeMs} < ${input.before.getTime()}`
            )
          )
      : db
          .select({
            stamp:
              sql`extract(epoch from ${managedMailMessage.sentAt}) * 1000`.as(
                "stamp"
              ),
          })
          .from(managedMailMessage)
          .where(
            and(
              managedVisible(input.mailboxId),
              gte(managedMailMessage.sentAt, new Date(from)),
              lt(managedMailMessage.sentAt, input.before)
            )
          );
  const rows = await db.execute<{ day: number; count: number }>(sql`
    select floor((stamp - ${from}::bigint) / ${dayMs})::int as day, count(*)::int as count
    from (${messages}) as mail group by 1
  `);
  const volume = Array.from({ length: volumeDays }, () => 0);
  for (const { day, count } of rows) {
    volume[day] = count;
  }
  return volume;
};

export const readOlderMailVolume = async (
  input: MailScope & { before: Date }
) => {
  await assertMailbox(input);
  return await retainedVolume(input);
};

type CandidateList = {
  feature: MailHistoryFeature;
  ids: Set<string>;
  truncated: boolean;
};

const mergeCandidates = (lists: CandidateList[]) => {
  const ids = new Set(lists.flatMap((list) => [...list.ids]));
  return {
    items: [...ids].map((id) => ({
      id,
      within: lists
        .filter((list) => list.ids.has(id))
        .map((list) => list.feature),
    })),
    truncated: lists
      .filter((list) => list.truncated)
      .map((list) => list.feature),
  };
};

const managedCandidates = async (input: Selection, after: Date) => {
  const lists = await Promise.all(
    input.features.map(async (feature) => {
      const rows = await db
        .select({ id: managedMailMessage.id })
        .from(managedMailMessage)
        .where(
          and(
            managedVisible(input.mailboxId),
            gte(managedMailMessage.sentAt, after),
            lt(managedMailMessage.sentAt, input.before),
            feature === "search"
              ? undefined
              : eq(managedMailMessage.direction, "inbound"),
            lt(
              managedMailMessage.createdAt,
              new Date(input.before.getTime() - arrivalGraceMs)
            ),
            feature === "autoLabel"
              ? eq(managedMailMessage.mailboxState, "active")
              : undefined
          )
        )
        .orderBy(desc(managedMailMessage.sentAt), desc(managedMailMessage.id))
        .limit(maxMessages + 1);
      return {
        feature,
        ids: new Set(rows.slice(0, maxMessages).map((row) => row.id)),
        truncated: rows.length > maxMessages,
      };
    })
  );
  return mergeCandidates(lists);
};

// Gmail's ID listing omits labels. The broadest query fixes newest-first
// order; narrower lists identify the subset eligible for each automation.
const gmailFilters = {
  autoLabel: "-in:sent in:inbox",
  importance: "-in:sent",
  search: "",
} satisfies Record<MailHistoryFeature, string>;

const gmailCandidates = async (input: Selection, after: Date) =>
  await runAuthorizedGmailMailbox(input, async (accessToken) => {
    const query = `after:${Math.floor(after.getTime() / 1000)} -in:drafts -in:spam -in:trash`;
    const features: MailHistoryFeature[] = [
      "search",
      "importance",
      "autoLabel",
    ];
    const lists = await Promise.all(
      features
        .filter((feature) => input.features.includes(feature))
        .map(async (feature) => {
          const cutoff = input.before.getTime() - arrivalGraceMs;
          const ids = new Set<string>();
          let pageToken: string | undefined;
          const pageSize = 500;
          for (
            let page = 0;
            page < Math.ceil(maxMessages / pageSize);
            page += 1
          ) {
            const result = await listGmailMessageIds(accessToken, {
              includeSpamTrash: false,
              maxResults: Math.min(pageSize, maxMessages - ids.size),
              pageToken,
              query: `${query} before:${Math.ceil(cutoff / 1000)} ${gmailFilters[feature]}`,
            });
            for (const id of result.messageIds) {
              ids.add(id);
            }
            pageToken = result.nextPageToken;
            if (!pageToken || ids.size >= maxMessages) {
              break;
            }
          }
          return { feature, ids, truncated: Boolean(pageToken) };
        })
    );
    return mergeCandidates(lists);
  });

export const selectOlderMail = async (input: Selection) => {
  await assertMailbox(input);
  const after = new Date(input.before.getTime() - input.days * dayMs);
  const [volume, candidates] = await Promise.all([
    retainedVolume(input),
    input.provider === "gmail"
      ? gmailCandidates(input, after)
      : managedCandidates(input, after),
  ]);
  if (candidates.items.length === 0) {
    return {
      items: [],
      truncated: candidates.truncated,
      volume,
      volumeEstimated: false,
    };
  }
  const ids = sql`(select jsonb_array_elements_text(${JSON.stringify(candidates.items.map((item) => item.id))}::text::jsonb))`;
  const sources = semanticSourceQuery(
    { ...input, kind: "mail" },
    input.provider,
    after
  );
  const [pendingSearch, classified, labeled, captured, starter, arrivals] =
    await Promise.all([
      input.features.includes("search")
        ? db.execute<{ id: string }>(
            sql`select id from (${sources}) as sources where sources.id in ${ids} and not (${semanticSourceIndexed})`
          )
        : [],
      input.features.includes("importance")
        ? db
            .select({ id: mailMessageImportance.messageId })
            .from(mailMessageImportance)
            .where(
              and(
                eq(mailMessageImportance.mailboxId, input.mailboxId),
                sql`${mailMessageImportance.messageId} in ${ids}`,
                or(
                  ne(mailMessageImportance.state, "cancelled"),
                  isNotNull(mailMessageImportance.manualImportant)
                )
              )
            )
        : [],
      input.features.includes("autoLabel")
        ? db
            .select({ id: gmailAutoLabelEvent.gmailMessageId })
            .from(gmailAutoLabelEvent)
            .where(
              and(
                eq(gmailAutoLabelEvent.mailboxId, input.mailboxId),
                sql`${gmailAutoLabelEvent.gmailMessageId} in ${ids}`,
                or(
                  isNull(gmailAutoLabelEvent.mailHistoryRunId),
                  isNotNull(gmailAutoLabelEvent.appliedAt)
                )
              )
            )
        : [],
      input.provider === "gmail"
        ? db
            .select({
              id: gmailCapturedMessage.messageId,
              stamp: sql`${semanticGmailMessageTimeMs}`.mapWith(Number),
            })
            .from(gmailCapturedMessage)
            .where(
              and(
                gmailVisible(input.mailboxId),
                sql`${gmailCapturedMessage.messageId} in ${ids}`
              )
            )
        : [],
      input.features.includes("search")
        ? db.execute<{ id: string }>(starterMessageIds(input.mailboxId))
        : [],
      input.provider === "gmail"
        ? db
            .select({ id: gmailMessageWork.gmailMessageId })
            .from(gmailMessageWork)
            .where(
              and(
                eq(gmailMessageWork.mailboxId, input.mailboxId),
                sql`${gmailMessageWork.gmailMessageId} in ${ids}`,
                or(
                  isNull(gmailMessageWork.completedAt),
                  and(
                    eq(gmailMessageWork.triggerActions, true),
                    isNull(gmailMessageWork.actionsCompletedAt)
                  )
                )
              )
            )
        : [],
    ]);
  const starterIds = new Set(starter.map((row) => row.id));
  const labeledIds = new Set(labeled.map((row) => row.id));
  const pendingArrivals = new Set(arrivals.map((row) => row.id));
  const classifiedIds = new Set(classified.map((row) => row.id));
  const pendingSearchIds = new Set(pendingSearch.map((row) => row.id));
  const known = new Map(captured.map((row) => [row.id, row.stamp]));
  const eligible = {
    autoLabel: (id) => !labeledIds.has(id),
    importance: (id) => !classifiedIds.has(id),
    search: (id) =>
      !starterIds.has(id) &&
      (pendingSearchIds.has(id) ||
        (input.provider === "gmail" && !known.has(id))),
  } satisfies Record<MailHistoryFeature, (id: string) => boolean>;
  const items = candidates.items
    .filter(({ id }) => !pendingArrivals.has(id))
    .map(({ id, within }) => ({
      features: within.filter((feature) => eligible[feature](id)),
      id,
      within,
    }))
    .filter((item) => item.features.length > 0);
  const volumeEstimated =
    input.provider === "gmail" && captured.length < candidates.items.length;
  if (volumeEstimated) {
    // Avoid a metadata fetch per email. Interpolate only the gaps between
    // dates already recorded, using the provider's newest-first order.
    let next = 0;
    let newest = 0;
    for (let i = 0; i <= candidates.items.length; i += 1) {
      const stamp =
        i === candidates.items.length
          ? after.getTime()
          : known.get(candidates.items[i].id);
      if (stamp === undefined) {
        continue;
      }
      const oldest = Math.max(
        newest,
        Math.min(input.days, (input.before.getTime() - stamp) / dayMs)
      );
      for (let j = next; j < i; j += 1) {
        const age =
          newest + ((oldest - newest) * (j - next + 0.5)) / (i - next);
        volume[
          Math.max(volumeDays - input.days, volumeDays - 1 - Math.floor(age))
        ] += 1;
      }
      newest = oldest;
      next = i + 1;
    }
  }
  return { items, truncated: candidates.truncated, volume, volumeEstimated };
};

export const captureOlderMail = async (
  input: MailScope & { messageIds: string[]; before?: Date; days?: 7 | 30 | 90 }
) => {
  await assertMailbox(input);
  if (input.provider === "managed") {
    const rows = await db
      .select({ id: managedMailMessage.id })
      .from(managedMailMessage)
      .where(
        and(
          managedVisible(input.mailboxId),
          inArray(managedMailMessage.id, input.messageIds)
        )
      );
    const valid = new Set(rows.map((row) => row.id));
    return input.messageIds.filter((id) => valid.has(id));
  }
  return await runAuthorizedGmailMailbox(input, async (accessToken) => {
    const valid: string[] = [];
    for (const id of input.messageIds) {
      const snapshot = await getGmailCapturedSnapshot(accessToken, id).catch(
        (error: unknown) => {
          if (isGmailServiceError(error) && error.status === 404) {
            return null;
          }
          throw error;
        }
      );
      if (
        !snapshot ||
        snapshot.id !== id ||
        snapshot.labelIds.some((label) =>
          ["DRAFT", "SPAM", "TRASH"].includes(label)
        )
      ) {
        continue;
      }
      const stamp = Number(snapshot.internalDate);
      if (
        !Number.isSafeInteger(stamp) ||
        stamp <= 0 ||
        (input.before &&
          input.days &&
          (stamp >= input.before.getTime() ||
            stamp < input.before.getTime() - input.days * dayMs))
      ) {
        continue;
      }
      await assertMailbox(input);
      await writeGmailCapturedMessage({
        bulkRefresh: "defer",
        mailboxId: input.mailboxId,
        snapshot,
        source: "search",
      });
      valid.push(id);
    }
    return valid;
  });
};
