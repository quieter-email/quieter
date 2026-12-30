import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  gmailAutoLabelEvent,
  gmailCapturedMessage,
  gmailMessageWork,
  mailMessageImportance,
  managedMailMessage,
} from "@quieter/database/schema";
import type {
  MailHistoryFeature,
  MailHistoryCursor,
  mailHistoryRun,
} from "@quieter/database/schema";
import {
  getGmailBulkMessageState,
  getGmailCapturedSnapshot,
  isGmailServiceError,
  listGmailMessageIds,
} from "@quieter/gmail";
import type { OlderMailRange } from "@quieter/mail/search";
import { OLDER_MAIL_PAGE_SIZE, olderMailSince } from "@quieter/mail/search";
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
  range: OlderMailRange;
  cursor?: MailHistoryCursor;
  scanned?: number;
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
  total?: number;
  next: MailHistoryCursor | null;
};

const managedCandidates = async (
  input: Selection,
  after: Date,
  limit: number
) => {
  const { cursor } = input;
  const message = managedMailMessage;
  const lists = await Promise.all(
    input.features.map(async (feature): Promise<CandidateList> => {
      const filter = and(
        managedVisible(input.mailboxId),
        gte(message.sentAt, after),
        lt(message.sentAt, input.before),
        cursor?.provider === "managed"
          ? sql`(${message.sentAt}, ${message.id}) < (${cursor.sentAt}::timestamp, ${cursor.id})`
          : undefined,
        feature === "search" ? undefined : eq(message.direction, "inbound"),
        lt(
          message.createdAt,
          new Date(input.before.getTime() - arrivalGraceMs)
        ),
        feature === "autoLabel" ? eq(message.mailboxState, "active") : undefined
      );
      const rows = await db
        .select({
          id: message.id,
          sentAt: sql<string>`${message.sentAt}::text`,
        })
        .from(message)
        .where(filter)
        .orderBy(desc(message.sentAt), desc(message.id))
        .limit(limit + 1);
      const last = rows[limit - 1];
      const page = rows.slice(0, limit);
      return {
        feature,
        ids: new Set(page.map((row) => row.id)),
        next:
          rows.length > limit
            ? { id: last.id, provider: "managed", sentAt: last.sentAt }
            : null,
        total:
          !cursor && rows.length > limit && limit === OLDER_MAIL_PAGE_SIZE
            ? await db.$count(message, filter)
            : undefined,
      };
    })
  );
  return lists;
};

const gmailFilters = {
  autoLabel: "-in:sent in:inbox",
  importance: "-in:sent",
  search: "",
} satisfies Record<MailHistoryFeature, string>;

// A provider page token can expire while a run is paused. Reopen the last
// second and exclude the IDs already counted, including ties across batches.
const gmailBoundary = async (
  accessToken: string,
  ids: Set<string>,
  previous: Extract<MailHistoryCursor, { provider: "gmail" }> | undefined
): Promise<MailHistoryCursor> => {
  const ordered = [...ids];
  let beforeSeconds = 0;
  let start = ordered.length;
  for (let distance = 1; start > 0; distance *= 2) {
    start = Math.max(0, ordered.length - distance);
    const message = await getGmailBulkMessageState(
      accessToken,
      ordered[start]
    ).catch((error: unknown) => {
      if (isGmailServiceError(error) && error.status === 404) {
        return null;
      }
      throw error;
    });
    const stamp = Number(message?.internalDate);
    if (!Number.isSafeInteger(stamp) || stamp <= 0) {
      continue;
    }
    const second = Math.floor(stamp / 1000) + 1;
    if (beforeSeconds && second > beforeSeconds) {
      break;
    }
    beforeSeconds = second;
  }
  if (!beforeSeconds) {
    throw new Error("Missing Gmail date for older mail pagination");
  }
  const seen = ordered.slice(start);
  if (previous?.beforeSeconds === beforeSeconds) {
    seen.push(...previous.seen);
  }
  return { beforeSeconds, provider: "gmail", seen };
};

const gmailCandidates = async (input: Selection, after: Date, limit: number) =>
  await runAuthorizedGmailMailbox(input, async (accessToken) => {
    const since =
      after.getTime() > 1000
        ? `after:${Math.floor(after.getTime() / 1000) - 1} `
        : "";
    const cursor =
      input.cursor?.provider === "gmail" ? input.cursor : undefined;
    const cutoff =
      cursor?.beforeSeconds ??
      Math.floor((input.before.getTime() - arrivalGraceMs) / 1000);
    const seen = new Set(cursor?.seen);
    return await Promise.all(
      input.features.map(async (feature): Promise<CandidateList> => {
        const ids = new Set<string>();
        let total: number | undefined;
        let token: string | undefined;
        let overflow = false;
        const pageSize = 500;
        const maxPages = Math.ceil(
          (OLDER_MAIL_PAGE_SIZE + seen.size) / pageSize
        );
        for (let page = 0; page < maxPages; page += 1) {
          const result = await listGmailMessageIds(accessToken, {
            includeSpamTrash: false,
            maxResults: Math.min(pageSize, limit - ids.size + seen.size),
            pageToken: token,
            query: `${since}before:${cutoff} -in:drafts -in:spam -in:trash ${gmailFilters[feature]}`,
          });
          total ??= result.resultSizeEstimate;
          for (const id of result.messageIds) {
            if (seen.has(id)) {
              continue;
            }
            if (ids.size >= limit) {
              overflow = true;
              break;
            }
            ids.add(id);
          }
          token = result.nextPageToken;
          if (!token || ids.size >= limit) {
            break;
          }
        }
        if (token && !ids.size) {
          throw new Error("Gmail listing did not advance");
        }
        return {
          feature,
          ids,
          next:
            (token || overflow) &&
            (typeof input.range !== "object" ||
              !("newest" in input.range) ||
              ids.size + (input.scanned ?? 0) < input.range.newest) &&
            (!cursor || feature === input.features[0])
              ? await gmailBoundary(accessToken, ids, cursor)
              : null,
          total,
        };
      })
    );
  });

export const selectOlderMail = async (input: Selection) => {
  await assertMailbox(input);
  const { range, cursor, scanned = 0 } = input;
  if (cursor && cursor.provider !== input.provider) {
    throw new ORPCError("CONFLICT");
  }
  const after = olderMailSince(range, input.before);
  const remaining =
    typeof range === "object" && "newest" in range
      ? range.newest - scanned
      : Infinity;
  const limit = Math.min(remaining, OLDER_MAIL_PAGE_SIZE);
  const [volume, lists] = await Promise.all([
    cursor || typeof range !== "number" ? [] : retainedVolume(input),
    input.provider === "gmail"
      ? gmailCandidates(input, after, limit)
      : managedCandidates(input, after, limit),
  ]);
  const pages = lists.map(({ feature, ids, next, total }) => {
    const more = next !== null && ids.size < remaining;
    let estimate = ids.size;
    if (more) {
      estimate =
        total !== undefined && total > ids.size && Number.isSafeInteger(total)
          ? Math.min(remaining, total)
          : remaining;
    }
    return {
      feature,
      next: ids.size >= remaining ? null : next,
      overlap: lists.map((other) => ({
        count:
          other.feature === feature
            ? ids.size
            : [...ids].filter((id) => other.ids.has(id)).length,
        feature: other.feature,
      })),
      size: ids.size,
      total: Number.isFinite(estimate) ? estimate : null,
    };
  });
  const candidateIds = cursor
    ? [...lists[0].ids]
    : [...new Set(lists.flatMap((list) => [...list.ids]))];
  const candidates = candidateIds.map((id) => ({
    id,
    within: lists
      .filter((list) => list.ids.has(id))
      .map((list) => list.feature),
  }));
  if (!candidates.length) {
    return { items: [], pages, volume, volumeEstimated: false };
  }
  const ids = sql`any(${sql.param(candidates.map((item) => item.id))}::text[])`;
  const sources = semanticSourceQuery(
    { ...input, kind: "mail" },
    input.provider,
    after
  );
  const [pendingSearch, classified, labeled, captured, starter, arrivals] =
    await Promise.all([
      input.features.includes("search")
        ? db.execute<{ id: string }>(
            sql`select id from (${sources}) as sources where sources.id = ${ids} and not (${semanticSourceIndexed})`
          )
        : [],
      input.features.includes("importance")
        ? db
            .select({ id: mailMessageImportance.messageId })
            .from(mailMessageImportance)
            .where(
              and(
                eq(mailMessageImportance.mailboxId, input.mailboxId),
                sql`${mailMessageImportance.messageId} = ${ids}`,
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
                sql`${gmailAutoLabelEvent.gmailMessageId} = ${ids}`,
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
                sql`${gmailCapturedMessage.messageId} = ${ids}`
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
                sql`${gmailMessageWork.gmailMessageId} = ${ids}`,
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
  const items = candidates
    .filter(({ id }) => !pendingArrivals.has(id))
    .map(({ id, within }) => ({
      features: within.filter((feature) => eligible[feature](id)),
      id,
      within,
    }))
    .filter((item) => item.features.length > 0);
  const volumeEstimated =
    input.provider === "gmail" && captured.length < candidates.length;
  if (volumeEstimated && typeof range === "number" && !cursor) {
    // Avoid a metadata fetch per email. Interpolate only the gaps between
    // dates already recorded, using the provider's newest-first order.
    let next = 0;
    let newest = 0;
    for (let i = 0; i <= candidates.length; i += 1) {
      const stamp =
        i === candidates.length ? after.getTime() : known.get(candidates[i].id);
      if (stamp === undefined) {
        continue;
      }
      const oldest = Math.max(
        newest,
        Math.min(range, (input.before.getTime() - stamp) / dayMs)
      );
      for (let j = next; j < i; j += 1) {
        const age =
          newest + ((oldest - newest) * (j - next + 0.5)) / (i - next);
        volume[
          Math.max(volumeDays - range, volumeDays - 1 - Math.floor(age))
        ] += 1;
      }
      newest = oldest;
      next = i + 1;
    }
  }
  return { items, pages, volume, volumeEstimated };
};

export const historyPage = (
  selection: Awaited<ReturnType<typeof selectOlderMail>>,
  range: OlderMailRange,
  features: MailHistoryFeature[],
  previous?: NonNullable<typeof mailHistoryRun.$inferSelect.page>
) => {
  const list = selection.pages.find((page) => page.feature === features[0]);
  if (!list) {
    throw new ORPCError("CONFLICT");
  }
  const items = selection.items
    .filter((item) => item.within.includes(list.feature))
    .map((item) => ({
      features: item.features.filter((feature) => features.includes(feature)),
      id: item.id,
    }))
    .filter((item) => item.features.length > 0);
  return {
    count: list.size,
    items,
    page: {
      completed: (previous?.completed ?? 0) + (previous?.pending ?? 0),
      estimatedHigh: previous?.estimatedHigh,
      next: list.next,
      pending: items.length,
      range,
      scanned: (previous?.scanned ?? 0) + list.size,
    },
  };
};

export const captureOlderMail = async (
  input: MailScope & {
    messageIds: string[];
    before: Date;
    range: OlderMailRange;
  }
) => {
  await assertMailbox(input);
  const after = olderMailSince(input.range, input.before);
  const valid = new Map<string, { inbound: boolean; inbox: boolean }>();
  if (input.messageIds.length === 0) {
    return valid;
  }
  if (input.provider === "managed") {
    const rows = await db
      .select({
        direction: managedMailMessage.direction,
        id: managedMailMessage.id,
        state: managedMailMessage.mailboxState,
      })
      .from(managedMailMessage)
      .where(
        and(
          managedVisible(input.mailboxId),
          gte(managedMailMessage.sentAt, after),
          lt(managedMailMessage.sentAt, input.before),
          inArray(managedMailMessage.id, input.messageIds)
        )
      );
    for (const row of rows) {
      valid.set(row.id, {
        inbound: row.direction === "inbound",
        inbox: row.state === "active",
      });
    }
    return valid;
  }
  return await runAuthorizedGmailMailbox(input, async (accessToken) => {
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
        stamp >= input.before.getTime() - arrivalGraceMs ||
        stamp < after.getTime()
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
      valid.set(id, {
        inbound: !snapshot.labelIds.includes("SENT"),
        inbox: snapshot.labelIds.includes("INBOX"),
      });
    }
    return valid;
  });
};
