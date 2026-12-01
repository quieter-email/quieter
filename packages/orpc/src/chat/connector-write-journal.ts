import { db } from "@quieter/database/client";
import { chat, chatMessage } from "@quieter/database/schema";
import type { ChatMessagePart } from "@quieter/database/schema";
import { and, eq, ne, sql } from "drizzle-orm";

import { hashRequest } from "../request-hash";
import { replaceChatParts } from "./continuation";

export const connectorWriteOutcome = (part: ChatMessagePart) => {
  if (part.state === "output-error" && part.attempted !== false) {
    return "unresolved";
  }
  if (part.state === "output-available") {
    const { output } = part;
    const status =
      typeof output === "object" && output !== null && "status" in output
        ? output.status
        : undefined;
    if (status === "success") {
      return "confirmed";
    }
    if (status !== "rejected") {
      return "unresolved";
    }
  }
  return null;
};

export const claimConnectorWrite = async (
  input: Parameters<typeof replaceChatParts>[0] & {
    mailboxId: string;
    write: ChatMessagePart;
  }
) => {
  const action = hashRequest({ input: input.write.input });
  const candidate = JSON.stringify([
    { input: input.write.input, type: "tool-connector_write" },
  ]);
  return await db.transaction(async (transaction) => {
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${hashRequest({
        action,
        mailboxId: input.mailboxId,
        purpose: "chat-connector-write",
        userId: input.userId,
      })}, 0))`
    );
    const rows = await transaction
      .select({ parts: chatMessage.parts })
      .from(chat)
      .innerJoin(
        chatMessage,
        and(
          eq(chatMessage.chatId, chat.id),
          eq(chatMessage.userId, chat.userId)
        )
      )
      .where(
        and(
          eq(chat.mailboxId, input.mailboxId),
          eq(chat.userId, input.userId),
          eq(chatMessage.role, "assistant"),
          ne(chatMessage.id, input.messageId),
          sql`${chatMessage.parts} @> ${candidate}::jsonb`
        )
      );
    if (
      rows.some(({ parts }) =>
        parts.some(
          (part) =>
            part.type === "tool-connector_write" &&
            // Edit forks retain the transcript but strip the original journal lease.
            part.foreground !== undefined &&
            connectorWriteOutcome(part) === "unresolved" &&
            hashRequest({ input: part.input }) === action
        )
      )
    ) {
      return "unresolved";
    }
    return (await replaceChatParts(input, transaction)) ? "claimed" : "changed";
  });
};
