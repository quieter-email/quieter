import type { mailboxAgentEffect } from "@quieter/database/schema";
import { z } from "zod";

const resultIdentitySchema = z.object({
  draftId: z.string().max(256).optional(),
  eventId: z.string().max(1024).optional(),
  htmlLink: z.string().max(2048).optional(),
  id: z.string().max(256).optional(),
  name: z.string().max(512).optional(),
  summary: z.string().max(512).optional(),
  title: z.string().max(512).optional(),
  url: z.string().max(2048).optional(),
  webUrl: z.string().max(2048).optional(),
});
const toolContentSchema = z.object({
  content: z.array(z.unknown()).optional(),
  event: z.unknown().optional(),
  structuredContent: z.unknown().optional(),
});
const textContentSchema = z.object({
  text: z.string(),
  type: z.literal("text"),
});
const maxInlineCursorLength = 2048;
const continuationSchema = z
  .object({
    calendarId: z.string().max(1024).optional(),
    continuationUnavailable: z.string().max(300).optional(),
    currentDate: z.iso.date().optional(),
    fetchedAt: z.iso.datetime({ offset: true }).optional(),
    hasMore: z.boolean().optional(),
    nextCursor: z.string().max(maxInlineCursorLength).nullish(),
    nextPage: z.number().int().nonnegative().optional(),
    nextPageToken: z.string().max(maxInlineCursorLength).optional(),
    partial: z.boolean().optional(),
    query: z.string().max(300).optional(),
    status: z.literal("success").optional(),
    timeMax: z.string().max(128).optional(),
    timeMin: z.string().max(128).optional(),
    timeZone: z.string().max(128).optional(),
  })
  .refine((value) => JSON.stringify(value).length <= 3000);

const getResultIdentity = (result: unknown) => {
  const candidates: unknown[] = [result];
  const content = toolContentSchema.safeParse(result);
  if (content.success) {
    candidates.unshift(content.data.event);
    candidates.push(content.data.structuredContent);
    for (const item of (content.data.content ?? []).slice(0, 16)) {
      const text = textContentSchema.safeParse(item);
      if (!text.success) {
        continue;
      }
      try {
        candidates.push(JSON.parse(text.data.text));
      } catch {
        continue;
      }
    }
  }
  const identity = candidates
    .map((candidate) => resultIdentitySchema.safeParse(candidate))
    .find(
      (candidate) =>
        candidate.success &&
        Object.values(candidate.data).some((value) => value !== undefined)
    );
  let url: string | null = null;
  const candidateUrl =
    identity?.success === true
      ? (identity.data.url ?? identity.data.htmlLink ?? identity.data.webUrl)
      : undefined;
  if (candidateUrl !== undefined) {
    try {
      const parsed = new URL(candidateUrl);
      if (
        parsed.protocol === "https:" &&
        parsed.href.length <= 2048 &&
        ([
          "linear.app",
          "calendar.google.com",
          "notion.so",
          "todoist.com",
          "app.clickup.com",
          "outlook.office.com",
          "outlook.office365.com",
          "outlook.live.com",
        ].some(
          (hostname) =>
            parsed.hostname === hostname ||
            parsed.hostname.endsWith(`.${hostname}`)
        ) ||
          (parsed.hostname === "www.google.com" &&
            parsed.pathname.startsWith("/calendar/")))
      ) {
        url = parsed.href;
      }
    } catch {
      url = null;
    }
  }
  return {
    externalId:
      identity?.success === true
        ? (identity.data.id ??
          identity.data.draftId ??
          identity.data.eventId ??
          null)
        : null,
    title:
      identity?.success === true
        ? (identity.data.title ??
          identity.data.name ??
          identity.data.summary ??
          null)
        : null,
    url,
  };
};

export type AgentContinuation =
  | { cursor: string }
  | { remaining: Record<string, unknown> };

export const boundAgentToolOutput = (
  value: unknown,
  page?: { handle: string; save: (continuation: AgentContinuation) => void }
): unknown => {
  const maxLength = 8000;
  const cursor =
    typeof value === "object" &&
    value !== null &&
    "nextCursor" in value &&
    typeof value.nextCursor === "string" &&
    value.nextCursor.length > 0
      ? value.nextCursor
      : undefined;
  const output =
    cursor && page && typeof value === "object"
      ? { ...value, nextCursor: page.handle }
      : value;
  const serialized = JSON.stringify(output) ?? "null";
  if (
    serialized.length > maxLength &&
    page &&
    typeof value === "object" &&
    value !== null
  ) {
    // Drain complete items from this provider page before advancing its cursor.
    const entries: [string, unknown][] = Object.entries(value);
    const lists = entries.filter((entry): entry is [string, unknown[]] =>
      Array.isArray(entry[1])
    );
    const [list] = lists;
    if (lists.length === 1 && list !== undefined) {
      const [key, items] = list;
      const chunk = {
        ...value,
        continuationUnavailable: undefined,
        hasMore: true,
        [key]: [],
        nextCursor: page.handle,
      };
      let { length } = JSON.stringify(chunk);
      let count = 0;
      for (const item of items) {
        length += (JSON.stringify(item) ?? "null").length + (count > 0 ? 1 : 0);
        if (length > maxLength) {
          break;
        }
        count += 1;
      }
      const take = Math.max(1, Math.min(count, items.length - 1));
      if (take < items.length) {
        page.save({ remaining: { ...value, [key]: items.slice(take) } });
        const current = { ...chunk, [key]: items.slice(0, take) };
        return count > 0 ? current : boundAgentToolOutput(current);
      }
    }
  }
  if (cursor && page) {
    page.save({ cursor });
  }
  if (serialized.length <= maxLength) {
    return output;
  }
  const identity = getResultIdentity(output);
  const continuation = continuationSchema.safeParse(output).data;
  // Keep opaque tokens out of the clipped preview, even if the metadata is too large.
  const hasPageToken =
    typeof output === "object" &&
    output !== null &&
    (("nextCursor" in output && typeof output.nextCursor === "string") ||
      ("nextPageToken" in output && typeof output.nextPageToken === "string"));
  const preview = hasPageToken
    ? JSON.stringify({
        ...output,
        nextCursor: undefined,
        nextPageToken: undefined,
      })
    : serialized;
  const title =
    JSON.stringify(identity).length > 4000
      ? identity.title?.slice(0, 128)
      : identity.title;
  const envelope = {
    ...(identity.externalId === null ? {} : { id: identity.externalId }),
    ...(title === null || title === undefined ? {} : { title }),
    ...(identity.url === null ? {} : { url: identity.url }),
    ...continuation,
    ...(!continuation && hasPageToken
      ? {
          continuationUnavailable: "Narrow this lookup to see more results.",
          hasMore: true,
        }
      : {}),
    partial: true,
    truncated: true,
  };
  let low = 0;
  let high = Math.min(preview.length, maxLength);
  while (low < high) {
    const length = Math.ceil((low + high) / 2);
    if (
      JSON.stringify({ ...envelope, value: preview.slice(0, length) }).length >
      maxLength
    ) {
      high = length - 1;
    } else {
      low = length;
    }
  }
  return { ...envelope, value: preview.slice(0, low) };
};

export const getAgentEffectView = (
  effect: typeof mailboxAgentEffect.$inferSelect,
  capabilities: { toolId: string; label: string }[]
) => ({
  ...getResultIdentity(effect.result),
  id: effect.id,
  label:
    capabilities.find((capability) =>
      effect.toolId.endsWith(`:${capability.toolId}`)
    )?.label ?? "Connected account change",
  status: effect.status,
});
