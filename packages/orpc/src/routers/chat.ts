import { ORPCError } from "@orpc/server";
import {
  CHAT_LIST_PAGE_SIZE,
  CHAT_PROMPT_MAX_LENGTH,
  CHAT_RENAME_MAX_LENGTH,
  chatMailContextSchema,
} from "@quieter/ai/chat-context";
import {
  resolveBackgroundModel,
  resolveChatRoute,
} from "@quieter/ai/model-config";
import { getChatModelTokenRates } from "@quieter/ai/openrouter";
import {
  OPENROUTER_TRANSCRIPTION_MODEL,
  openRouterAudioFormatSchema,
} from "@quieter/ai/transcription-format";
import { reportAiUsage } from "@quieter/billing";
import {
  createMailboxAiBillingContext,
  getStrictAiPrivacy,
} from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import { chat, chatMessage } from "@quieter/database/schema";
import { mailCategorySchema } from "@quieter/mail/data-plane";
import { reportError } from "@quieter/observability";
import {
  parseJsonEventStream,
  readUIMessageStream,
  uiMessageChunkSchema,
} from "ai";
import type { UIMessage, UIMessageChunk } from "ai";
import { and, desc, eq, exists, lt, or } from "drizzle-orm";
import { z } from "zod";

import { assertCanUseAi } from "../ai-access";
import { recordAiGeneratedMailBody } from "../ai-mail-authorship";
import { loadAiAgentContext, serializeAiAgentContext } from "../ai-memory";
import { decodeChatStreamError } from "../chat-errors";
import {
  checkConnectorWrite,
  deleteChatWithoutUnresolvedWrites,
  presentConnectorWriteRecovery,
  retryTodoistConnectorWrite,
} from "../chat/connector-write-journal";
import {
  cancelForegroundExchangeParts,
  FOREGROUND_LEASE_MS,
  normalizeExpiredChatParts,
  replaceChatParts,
} from "../chat/continuation";
import { createAiChatResponse } from "../chat/service";
import { assertAccessibleMailbox } from "../mailbox/service";
import { withMailboxReadEffects } from "../personal-gmail/admission";
import {
  browserSessionProcedure,
  mailboxIdSchema,
  protectedProcedure,
} from "./base";

const chatIdSchema = z.string().trim().min(1).max(128);
const connectorWriteIdentitySchema = z.object({
  chatId: chatIdSchema,
  mailboxId: mailboxIdSchema,
  messageId: chatIdSchema,
  toolCallId: z.string().min(1).max(256),
});
const chatTitleSchema = z.string().trim().min(1).max(CHAT_RENAME_MAX_LENGTH);
const CHAT_TRANSCRIPT_PAGE_SIZE = 50;
const chatAudioTranscriptionSchema = z.object({
  audioBase64: z.string().trim().min(1).max(14_000_000),
  chatId: chatIdSchema.optional(),
  durationMs: z.number().int().nonnegative().max(60_000),
  format: openRouterAudioFormatSchema,
  mailboxId: mailboxIdSchema,
  mode: z.enum(["chat", "email"]).default("chat"),
});

const findAuthorizedChat = async (
  chatId: string,
  mailboxId: string,
  userId: string
) => {
  const [authorizedChat] = await db
    .select()
    .from(chat)
    .where(
      and(
        eq(chat.id, chatId),
        eq(chat.mailboxId, mailboxId),
        eq(chat.userId, userId)
      )
    )
    .limit(1);
  if (authorizedChat === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Chat not found." });
  }
  return authorizedChat;
};

const getAuthorizedChat = async (
  chatId: string,
  mailboxId: string,
  userId: string
) => {
  const [, authorizedChat] = await Promise.all([
    assertAccessibleMailbox({ mailboxId, userId }),
    findAuthorizedChat(chatId, mailboxId, userId),
  ]);
  return authorizedChat;
};

export const chatRouter = {
  cancel: protectedProcedure
    .input(
      z.object({
        assistantMessageId: z.uuid(),
        beforeAdmission: z.boolean().optional(),
        chatId: chatIdSchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      await assertAccessibleMailbox({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      return await db.transaction(async (transaction) => {
        if (input.beforeAdmission === true) {
          await transaction
            .insert(chat)
            .values({
              createdAt: new Date(),
              id: input.chatId,
              mailboxId: input.mailboxId,
              title: null,
              updatedAt: new Date(),
              userId: context.userId,
            })
            .onConflictDoNothing();
        }
        const [authorizedChat] = await transaction
          .select({ id: chat.id })
          .from(chat)
          .where(
            and(
              eq(chat.id, input.chatId),
              eq(chat.mailboxId, input.mailboxId),
              eq(chat.userId, context.userId)
            )
          )
          .limit(1);
        if (authorizedChat === undefined) {
          return { cancelled: false };
        }
        const scope = and(
          eq(chatMessage.id, input.assistantMessageId),
          eq(chatMessage.chatId, authorizedChat.id),
          eq(chatMessage.userId, context.userId),
          eq(chatMessage.role, "assistant")
        );
        const [message] = await transaction
          .select({ parts: chatMessage.parts })
          .from(chatMessage)
          .where(scope)
          .for("update");
        if (message === undefined) {
          if (input.beforeAdmission !== true) {
            return { cancelled: false };
          }
          const [cancelled] = await transaction
            .insert(chatMessage)
            .values({
              chatId: authorizedChat.id,
              createdAt: new Date(),
              id: input.assistantMessageId,
              parts: [{ type: "data-foreground-cancelled" }],
              position: 0,
              role: "assistant",
              userId: context.userId,
            })
            .onConflictDoNothing()
            .returning({ id: chatMessage.id });
          return { cancelled: cancelled !== undefined };
        }
        const parts = cancelForegroundExchangeParts(message.parts);
        if (parts === message.parts) {
          return { cancelled: false };
        }
        await transaction.update(chatMessage).set({ parts }).where(scope);
        return { cancelled: true };
      });
    }),
  checkConnectorWrite: browserSessionProcedure
    .input(connectorWriteIdentitySchema)
    .handler(async ({ context, input }) => {
      await assertAccessibleMailbox({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      return await checkConnectorWrite({ ...input, userId: context.userId });
    }),
  defaults: protectedProcedure
    .route({ method: "GET" })
    .handler(async ({ context }) => {
      const strictAiPrivacy = await getStrictAiPrivacy(context.userId);
      const { availableModels, model } =
        await resolveChatRoute(strictAiPrivacy);
      return { availableModels, model };
    }),
  delete: protectedProcedure
    .input(z.object({ chatId: chatIdSchema, mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      const authorizedChat = await getAuthorizedChat(
        input.chatId,
        input.mailboxId,
        context.userId
      );
      await deleteChatWithoutUnresolvedWrites({
        chatId: authorizedChat.id,
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      return { deleted: true, id: authorizedChat.id };
    }),
  get: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        beforePosition: z.number().int().positive().optional(),
        chatId: chatIdSchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const authorizedChat = await getAuthorizedChat(
        input.chatId,
        input.mailboxId,
        context.userId
      );
      const messages = await db
        .select({
          createdAt: chatMessage.createdAt,
          id: chatMessage.id,
          parts: chatMessage.parts,
          position: chatMessage.position,
          role: chatMessage.role,
        })
        .from(chatMessage)
        .where(
          and(
            eq(chatMessage.chatId, authorizedChat.id),
            input.beforePosition === undefined
              ? undefined
              : lt(chatMessage.position, input.beforePosition)
          )
        )
        .orderBy(desc(chatMessage.position))
        .limit(CHAT_TRANSCRIPT_PAGE_SIZE + 1);
      const page = messages.slice(0, CHAT_TRANSCRIPT_PAGE_SIZE).toReversed();
      const normalizedMessages = await Promise.all(
        page.map(async (message) => {
          const parts = normalizeExpiredChatParts(message.parts);
          if (parts === message.parts) {
            return message;
          }
          let normalized = true;
          await withMailboxReadEffects(authorizedChat.mailboxId, async () => {
            normalized = await replaceChatParts({
              chatId: authorizedChat.id,
              expectedParts: message.parts,
              messageId: message.id,
              parts,
              userId: context.userId,
            });
          });
          return normalized ? { ...message, parts } : message;
        })
      );
      return {
        createdAt: authorizedChat.createdAt,
        id: authorizedChat.id,
        mailboxId: authorizedChat.mailboxId,
        messages: normalizedMessages.map(presentConnectorWriteRecovery),
        nextBeforePosition:
          messages.length > page.length ? (page[0]?.position ?? null) : null,
        title: authorizedChat.title,
        updatedAt: authorizedChat.updatedAt,
      };
    }),
  list: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        cursor: z.object({ id: chatIdSchema, updatedAt: z.date() }).optional(),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      await assertAccessibleMailbox({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      return await db
        .select({
          createdAt: chat.createdAt,
          id: chat.id,
          title: chat.title,
          updatedAt: chat.updatedAt,
        })
        .from(chat)
        .where(
          and(
            eq(chat.mailboxId, input.mailboxId),
            eq(chat.userId, context.userId),
            input.cursor === undefined
              ? undefined
              : or(
                  lt(chat.updatedAt, input.cursor.updatedAt),
                  and(
                    eq(chat.updatedAt, input.cursor.updatedAt),
                    lt(chat.id, input.cursor.id)
                  )
                ),
            exists(
              db
                .select({ id: chatMessage.id })
                .from(chatMessage)
                .where(
                  and(
                    eq(chatMessage.chatId, chat.id),
                    eq(chatMessage.role, "user")
                  )
                )
            )
          )
        )
        .orderBy(desc(chat.updatedAt), desc(chat.id))
        .limit(CHAT_LIST_PAGE_SIZE);
    }),
  modelTokenRates: protectedProcedure
    .route({ method: "GET" })
    .handler(getChatModelTokenRates),
  rename: protectedProcedure
    .input(
      z.object({
        chatId: chatIdSchema,
        mailboxId: mailboxIdSchema,
        title: chatTitleSchema,
      })
    )
    .handler(async ({ context, input }) => {
      await getAuthorizedChat(input.chatId, input.mailboxId, context.userId);
      const [updatedChat] = await db
        .update(chat)
        .set({ title: input.title, updatedAt: new Date() })
        .where(
          and(
            eq(chat.id, input.chatId),
            eq(chat.mailboxId, input.mailboxId),
            eq(chat.userId, context.userId)
          )
        )
        .returning({
          createdAt: chat.createdAt,
          id: chat.id,
          title: chat.title,
          updatedAt: chat.updatedAt,
        });
      if (updatedChat === undefined) {
        throw new ORPCError("NOT_FOUND", { message: "Chat not found." });
      }
      return updatedChat;
    }),
  reply: protectedProcedure
    .input(
      z.object({
        category: mailCategorySchema.default("inbox"),
        chatId: z.uuid(),
        context: chatMailContextSchema.optional(),
        mailboxId: mailboxIdSchema,
        messageId: z.uuid(),
        prompt: z.string().trim().min(1).max(CHAT_PROMPT_MAX_LENGTH),
      })
    )
    .handler(async ({ context, input, signal }) => {
      try {
        const response = await createAiChatResponse({
          body: {
            category: input.category,
            context: input.context,
            foreground: {
              capabilities: [],
              exchangeId: crypto.randomUUID(),
              expiresAt: Date.now() + FOREGROUND_LEASE_MS,
              generation: 1,
              tabId: input.chatId,
            },
            mailboxId: input.mailboxId,
            message: {
              id: input.messageId,
              parts: [{ text: input.prompt, type: "text" }],
              role: "user",
            },
            threadId: input.chatId,
            trigger: "submit-message",
          },
          request: { signal: signal ?? new AbortController().signal },
          scheduleBackgroundTask: context.scheduleBackgroundTask,
          toolAccess: "read",
          userId: context.userId,
        });
        if (response.body === null) {
          throw new Error("Chat returned no reply stream.");
        }
        const stream = parseJsonEventStream({
          schema: uiMessageChunkSchema,
          stream: response.body,
        }).pipeThrough(
          new TransformStream<
            | { success: true; value: UIMessageChunk }
            | { success: false; error: unknown },
            UIMessageChunk
          >({
            transform(part, controller) {
              if (!part.success) {
                throw part.error;
              }
              controller.enqueue(part.value);
            },
          })
        );
        let reply: UIMessage | undefined;
        for await (const message of readUIMessageStream({
          stream,
          terminateOnError: true,
        })) {
          reply = message;
        }
        return { chatId: input.chatId, reply };
      } catch (error) {
        const decoded =
          error instanceof Error ? decodeChatStreamError(error) : error;
        if (
          decoded instanceof Error &&
          "status" in decoded &&
          typeof decoded.status === "number" &&
          decoded.status >= 400 &&
          decoded.status < 500
        ) {
          throw new ORPCError("CHAT_REQUEST_FAILED", {
            message: decoded.message,
            status: decoded.status,
          });
        }
        throw error;
      }
    }),
  retryConnectorWrite: browserSessionProcedure
    .input(connectorWriteIdentitySchema)
    .handler(async ({ context, input, signal }) => {
      await assertAccessibleMailbox({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      return await retryTodoistConnectorWrite({
        ...input,
        signal,
        userId: context.userId,
      });
    }),
  transcribeAudio: protectedProcedure
    .input(chatAudioTranscriptionSchema)
    .handler(async ({ context, input, signal }) => {
      signal?.throwIfAborted();
      const accessibleMailbox = await assertAccessibleMailbox({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      await assertCanUseAi({
        organizationId: accessibleMailbox.organizationId,
        userId: context.userId,
      });
      if (input.chatId !== undefined) {
        await findAuthorizedChat(input.chatId, input.mailboxId, context.userId);
      }

      context.signal?.throwIfAborted();
      const { generateOpenRouterTranscription } =
        await import("@quieter/ai/openrouter-transcription");
      const transcriptionUsageId = `chat-transcription:${crypto.randomUUID()}`;
      const transcriptionBilling = await createMailboxAiBillingContext({
        externalId: transcriptionUsageId,
        mailboxId: input.mailboxId,
        usageKind: "dictation",
        userId: context.userId,
      });
      let result: Awaited<ReturnType<typeof generateOpenRouterTranscription>>;
      try {
        result = await generateOpenRouterTranscription({
          audioBase64: input.audioBase64,
          billing: transcriptionBilling,
          format: input.format,
          signal: context.signal,
        });
      } catch (error: unknown) {
        context.signal?.throwIfAborted();
        if (
          error instanceof ORPCError &&
          error.status >= 400 &&
          error.status < 500
        ) {
          throw error;
        }
        reportError(error, { operation: "chat:transcribe-audio" });
        const message =
          error instanceof Error &&
          (error.message.startsWith("Transcription ") ||
            error.message.startsWith("We could not transcribe "))
            ? error.message
            : "We could not transcribe that recording. Try recording it again.";
        throw new ORPCError("INTERNAL_SERVER_ERROR", { message });
      }
      const text = result.text.trim();
      if (!text) {
        throw new ORPCError("BAD_REQUEST", {
          message: "No speech was detected.",
        });
      }

      const responseText = await (async () => {
        let formatted: string;
        try {
          context.signal?.throwIfAborted();
          const { formatTranscribedText } =
            await import("@quieter/ai/format-transcribed-text");
          const memoryContext =
            input.mode === "email"
              ? await loadAiAgentContext({
                  agent: "compose",
                  mailboxId: input.mailboxId,
                  query: text,
                  semantic: {
                    billingMailboxId: input.mailboxId,
                    signal: context.signal,
                  },
                  userId: context.userId,
                })
              : null;
          context.signal?.throwIfAborted();
          const formatUsageId = `chat-transcription-format:${crypto.randomUUID()}`;
          formatted = await formatTranscribedText({
            abortSignal: signal,
            billing: { ...transcriptionBilling, groupId: formatUsageId },
            memoryContext:
              memoryContext === null
                ? null
                : serializeAiAgentContext(memoryContext),
            mode: input.mode,
            onUsage: (usage) => {
              void reportAiUsage({
                chatId: input.chatId ?? null,
                completionTokens: usage.completionTokens,
                costUsd: usage.costUsd,
                externalId: formatUsageId,
                mailboxId: input.mailboxId,
                model: resolveBackgroundModel(),
                promptTokens: usage.promptTokens,
                promptTokensDetails: {
                  cacheWriteTokens: usage.cacheWriteTokens,
                  cachedTokens: usage.cachedTokens,
                },
                usageKind: "dictation",
                userId: context.userId,
              }).catch((error: unknown) => {
                reportError(error, {
                  operation: "chat:report-transcription-usage",
                });
              });
            },
            transcript: text,
          });
        } catch (error) {
          signal?.throwIfAborted();
          if (
            context.signal?.aborted !== true &&
            !(error instanceof ORPCError && error.status < 500)
          ) {
            reportError(new Error("Dictation cleanup failed."), {
              operation: "chat:format-transcribed-text",
            });
          }
          return text;
        }
        if (!formatted.trim()) {
          return text;
        }
        if (input.mode === "email") {
          try {
            await recordAiGeneratedMailBody({
              bodyText: formatted,
              mailboxId: input.mailboxId,
              userId: context.userId,
            });
          } catch (error) {
            reportError(error, { operation: "chat:record-dictated-mail-body" });
            return text;
          }
        }
        return formatted;
      })();

      const { cost } = result.usage;
      if (typeof cost === "number" && Number.isFinite(cost) && cost > 0) {
        await reportAiUsage({
          chatId: input.chatId ?? null,
          completionTokens: result.usage.completionTokens,
          costUsd: cost,
          externalId: transcriptionUsageId,
          mailboxId: input.mailboxId,
          model: OPENROUTER_TRANSCRIPTION_MODEL,
          promptTokens: result.usage.promptTokens,
          usageKind: "dictation",
          userId: context.userId,
        }).catch((error: unknown) => {
          reportError(error, { operation: "chat:report-transcription-usage" });
        });
      }
      return { text: responseText };
    }),
};
