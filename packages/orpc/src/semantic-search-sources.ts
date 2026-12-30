import { SEARCH_EMBEDDING_MODEL_KEY } from "@quieter/ai/search-embeddings";
import {
  aiMemory,
  chat,
  chatMessage,
  gmailCapturedMessage,
  managedMailMessage,
  semanticEmbedding,
  semanticIndexRequest,
} from "@quieter/database/schema";
import { MAIL_MESSAGE_ANALYSIS_VERSION } from "@quieter/mail/capture";
import { gte, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { gmailCapturedBodyText } from "./gmail-captured-body";

export type SemanticSearchScope = {
  kind: "memory" | "chat" | "mail";
  mailboxId: string;
  userId: string;
};

const gmailInternalDate = sql`(${gmailCapturedMessage.snapshot}->>'internalDate')`;
export const semanticGmailMessageTimeMs = sql`case
  when ${gmailInternalDate} ~ '^[0-9]{1,15}$' then ${gmailInternalDate}::bigint
end`;

export const semanticSourceIndexed = sql`sources."sourceRevision" is not null and
  (select count(*) from ${semanticEmbedding} e
    where e."sourceKey" = sources."sourceKey" and e.model = ${SEARCH_EMBEDDING_MODEL_KEY}
      and e."sourceRevision" = sources."sourceRevision") = ceil(char_length(sources.content)::numeric / 2000)`;

export const starterMessageIds = (mailboxId: string) => sql`
  select unnest(${semanticIndexRequest.mailBackfillMessageIds}) as id
  from ${semanticIndexRequest}
  where ${semanticIndexRequest.mailboxId} = ${mailboxId}
    and ${semanticIndexRequest.kind} = 'mail'
    and ${semanticIndexRequest.preparationPayer} is not null
    and ${semanticIndexRequest.mailLiveSince} = ${semanticIndexRequest.mailBackfillStartedAt}`;

export const semanticSourceQuery = (
  input: SemanticSearchScope,
  provider: "gmail" | "managed",
  mailCutoff: Date,
  {
    includeIndexedMail = false,
    messageIds,
    liveSince,
  }: {
    includeIndexedMail?: boolean;
    liveSince?: Date;
    messageIds?: string[];
  } = {}
) => {
  let projected: SQL;
  if (input.kind === "memory") {
    projected = sql`select 'memory'::text as kind, ${aiMemory.id} as id,
          ${aiMemory.content} as content, ${aiMemory.summary} as title, ${aiMemory.version} as version, true as "metadataReady",
          null::text as "threadId", null::text as "chatId", ${aiMemory.updatedAt} as "updatedAt", true as "withinBackfill",
          ${aiMemory.id} as "memoryId", null::text as "chatMessageId",
          null::text as "gmailMailboxId", null::text as "gmailMessageId", null::text as "managedMessageId"
        from ${aiMemory}
        where ${aiMemory.scope} = 'user' and ${aiMemory.scopeKey} = ${`user:${input.userId}`}
          and ${aiMemory.userId} = ${input.userId} and ${aiMemory.status} = 'active'
          and (${aiMemory.expiresAt} is null or ${aiMemory.expiresAt} > now())
          and (${aiMemory.metadata}->>'sourceMailboxId' is null or ${aiMemory.metadata}->>'sourceMailboxId' = ${input.mailboxId})`;
  } else if (input.kind === "chat") {
    projected = sql`select 'chat'::text as kind, ${chatMessage.id} as id,
            coalesce((select string_agg(part->>'text', '' order by ordinal)
              from jsonb_array_elements(${chatMessage.parts}) with ordinality as parts(part, ordinal)
              where part->>'type' = 'text'), '') as content,
            coalesce(${chat.title}, 'New chat') as title, 0 as version, true as "metadataReady",
            null::text as "threadId", ${chat.id} as "chatId", ${chat.updatedAt} as "updatedAt", true as "withinBackfill",
            null::text as "memoryId", ${chatMessage.id} as "chatMessageId",
            null::text as "gmailMailboxId", null::text as "gmailMessageId", null::text as "managedMessageId"
          from ${chatMessage} inner join ${chat} on ${chat.id} = ${chatMessage.chatId} and ${chat.userId} = ${chatMessage.userId}
          where ${chat.userId} = ${input.userId} and ${chat.mailboxId} = ${input.mailboxId}
            and ${chatMessage.role} in ('user', 'assistant')`;
  } else if (provider === "gmail") {
    const withinBackfill = sql`(${semanticGmailMessageTimeMs} >= ${mailCutoff.getTime()}
      ${
        liveSince === undefined
          ? sql``
          : sql`and (${gmailCapturedMessage.source} <> 'search'
        or ${semanticGmailMessageTimeMs} <= ${liveSince.getTime()})`
      })`;
    const eligible = includeIndexedMail
      ? sql`(${withinBackfill} or exists (select 1 from ${semanticEmbedding}
          where ${semanticEmbedding.gmailMailboxId} = ${gmailCapturedMessage.mailboxId}
            and ${semanticEmbedding.gmailMessageId} = ${gmailCapturedMessage.messageId}
            and ${semanticEmbedding.model} = ${SEARCH_EMBEDDING_MODEL_KEY}))`
      : withinBackfill;
    projected = sql`select 'gmail'::text as kind, ${gmailCapturedMessage.messageId} as id,
              concat_ws(E'\n',
                ${gmailCapturedMessage.analysis}->>'subject',
                coalesce(nullif(${gmailCapturedBodyText}, ''),
                  ${gmailCapturedMessage.analysis}->>'htmlText')) as content,
              coalesce(${gmailCapturedMessage.analysis}->>'subject', 'Message') as title, 0 as version,
              coalesce(${gmailCapturedMessage.analysis}->>'version' = ${String(MAIL_MESSAGE_ANALYSIS_VERSION)}, false) as "metadataReady",
              ${gmailCapturedMessage.snapshot}->>'threadId' as "threadId", null::text as "chatId",
              coalesce(to_timestamp(${semanticGmailMessageTimeMs} / 1000.0), ${gmailCapturedMessage.capturedAt} at time zone 'UTC') as "updatedAt",
              (${withinBackfill}) as "withinBackfill",
              null::text as "memoryId", null::text as "chatMessageId",
              ${gmailCapturedMessage.mailboxId} as "gmailMailboxId", ${gmailCapturedMessage.messageId} as "gmailMessageId",
              null::text as "managedMessageId"
            from ${gmailCapturedMessage}
            where ${gmailCapturedMessage.mailboxId} = ${input.mailboxId}
              ${messageIds === undefined ? sql`` : sql`and ${inArray(gmailCapturedMessage.messageId, messageIds)}`}
              and ${gmailCapturedMessage.deletedAt} is null and ${gmailCapturedMessage.snapshot} is not null
              and ${eligible}
              and not (coalesce(${gmailCapturedMessage.snapshot}->'labelIds', '[]'::jsonb) ?| array['DRAFT', 'SPAM', 'TRASH'])`;
  } else {
    const withinBackfill = gte(managedMailMessage.sentAt, mailCutoff);
    const eligible = includeIndexedMail
      ? sql`(${withinBackfill} or exists (select 1 from ${semanticEmbedding}
          where ${semanticEmbedding.managedMessageId} = ${managedMailMessage.id}
            and ${semanticEmbedding.model} = ${SEARCH_EMBEDDING_MODEL_KEY}))`
      : withinBackfill;
    projected = sql`select 'managed'::text as kind, ${managedMailMessage.id} as id,
              concat_ws(E'\n', ${managedMailMessage.subject}, coalesce(nullif(${managedMailMessage.bodyText}, ''),
                ${managedMailMessage.analysis}->>'htmlText')) as content,
              coalesce(${managedMailMessage.subject}, 'Message') as title, 0 as version,
              coalesce(${managedMailMessage.analysis}->>'version' = ${String(MAIL_MESSAGE_ANALYSIS_VERSION)}, false) as "metadataReady",
              ${managedMailMessage.threadId} as "threadId", null::text as "chatId", ${managedMailMessage.sentAt} as "updatedAt",
              (${withinBackfill}) as "withinBackfill",
              null::text as "memoryId", null::text as "chatMessageId", null::text as "gmailMailboxId", null::text as "gmailMessageId",
              ${managedMailMessage.id} as "managedMessageId"
            from ${managedMailMessage}
            where ${managedMailMessage.mailboxId} = ${input.mailboxId}
              ${messageIds === undefined ? sql`` : sql`and ${inArray(managedMailMessage.id, messageIds)}`}
              and ${eligible}
              and ${managedMailMessage.mailboxState} in ('active', 'done')`;
  }
  const whitespacePattern =
    "[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+";
  const sources = sql`select normalized.*, case when "metadataReady" then md5(jsonb_build_array(content, version)::text) end as "sourceRevision",
      jsonb_build_array(kind, id, coalesce("gmailMailboxId", ''))::text as "sourceKey"
    from (
      select kind, id, btrim(regexp_replace(content, ${whitespacePattern}, ' ', 'g')) as content,
        title, version, "metadataReady", "threadId", "chatId", "updatedAt", "withinBackfill", "memoryId", "chatMessageId",
        "gmailMailboxId", "gmailMessageId", "managedMessageId"
      from (${projected}) as projected
    ) as normalized where content <> '' or not "metadataReady"`;
  if (!includeIndexedMail || input.kind !== "mail") {
    return sources;
  }
  return sql`select * from (${sources}) as candidate
    where candidate."withinBackfill" or exists (
      select 1 from ${semanticEmbedding} e where e."sourceKey" = candidate."sourceKey"
        and e.model = ${SEARCH_EMBEDDING_MODEL_KEY} and e."sourceRevision" = candidate."sourceRevision"
    )`;
};
