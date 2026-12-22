import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import {
  AI_MEMORY_CATEGORIES,
  AI_MEMORY_CONTENT_MAX_LENGTH,
  AI_MEMORY_REQUEST_MAX_LENGTH,
} from "@quieter/ai/ai-memory";
import { AUTO_LABEL_MODEL } from "@quieter/ai/classify-gmail-message";
import { resolveBackgroundModel } from "@quieter/ai/model-config";
import {
  InvalidMailSearchProposalError,
  MAIL_SEARCH_QUERY_MAX_LENGTH,
  parseMailSearchWithAi,
} from "@quieter/ai/parse-mail-search";
import type { ParsedMailSearch } from "@quieter/ai/parse-mail-search";
import { reportAiUsage } from "@quieter/billing";
import {
  createMailboxAiBillingContext,
  getStrictAiPrivacy,
} from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import { user, userAiContextEvent } from "@quieter/database/schema";
import { mailCategorySchema } from "@quieter/mail/data-plane";
import {
  normalizeStructuredMailSearch,
  serializeStructuredSearchState,
} from "@quieter/mail/search";
import { getMailSearchIssue } from "@quieter/mail/search-expression";
import { reportError } from "@quieter/observability";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { assertCanUseAi } from "../ai-access";
import {
  AI_MEMORY_LEARNING_PROMPT_MAX_LENGTH,
  exportPersonalAiMemory,
  forgetAiMemories,
  forgetAiMemory,
  getPersonalAiMemoryScopeConfig,
  listPersonalAiMemory,
  loadAiAgentContext,
  purgePersonalAiMemory,
  readPersonalAiMemory,
  requestAiMemoryUpdate,
  saveAiMemory,
  searchAiMemory,
  serializeAiAgentContext,
  updateAiMemoryScopeConfig,
} from "../ai-memory";
import {
  listMailboxMemoryBootstraps,
  retryMailboxMemoryBootstrap,
} from "../ai-memory-capture";
import { AI_MEMORY_BULK_DELETE_LIMIT } from "../ai-memory-contract";
import { assertAccessibleMailbox } from "../mailbox/service";
import { withProductionMailboxOperation } from "../personal-gmail/admission";
import {
  replySuggestionInputSchema,
  requestReplySuggestion,
} from "../reply-suggestion";
import {
  browserSessionProcedure,
  mailboxIdSchema,
  protectedProcedure,
} from "./base";

const serializeModels = () => {
  const backgroundModel = resolveBackgroundModel();
  return {
    autoLabel: AUTO_LABEL_MODEL,
    searchFilter: backgroundModel,
  };
};

const loadSettings = async (userId: string) => {
  const [memoryConfig, learning, strictAiPrivacy] = await Promise.all([
    getPersonalAiMemoryScopeConfig(userId),
    listMailboxMemoryBootstraps(userId),
    getStrictAiPrivacy(userId),
  ]);
  const pending =
    learning.length === 0
      ? []
      : await db
          .select({
            failedCount:
              sql<number>`count(*) filter (where ${userAiContextEvent.lastError} is not null)`.mapWith(
                Number
              ),
            mailboxId: userAiContextEvent.mailboxId,
            needsBalance: sql<boolean>`bool_or(${userAiContextEvent.lastError} like '%usage balance%')`,
            pendingCount: count(),
          })
          .from(userAiContextEvent)
          .where(
            and(
              eq(userAiContextEvent.userId, userId),
              inArray(
                userAiContextEvent.mailboxId,
                learning.map((item) => item.mailboxId)
              ),
              eq(sql`${userAiContextEvent.metadata}->>'memoryScope'`, "user"),
              isNull(userAiContextEvent.mergedAt),
              isNull(userAiContextEvent.skippedAt)
            )
          )
          .groupBy(userAiContextEvent.mailboxId);
  const pendingByMailbox = new Map(
    pending.map((item) => [item.mailboxId, item])
  );
  return {
    memory: {
      enabled: memoryConfig.activeLearningEnabled,
      learning: learning.map((item) => {
        const queued = pendingByMailbox.get(item.mailboxId);
        return {
          ...item,
          failedCount: queued?.failedCount ?? 0,
          needsBalance: queued?.needsBalance ?? false,
          pendingCount: queued?.pendingCount ?? 0,
        };
      }),
      revision: memoryConfig.revision,
    },
    models: serializeModels(),
    strictAiPrivacy,
  };
};

const getBillingMailboxId = async (userId: string) => {
  const [record] = await db
    .select({ defaultMailboxId: user.defaultMailboxId })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return record?.defaultMailboxId ?? null;
};

const toUserMemoryError = (error: unknown) => {
  if (error instanceof ORPCError) {
    return error;
  }
  reportError(error, { operation: "ai-memory:request" });
  return new ORPCError("INTERNAL_SERVER_ERROR", {
    message: "quieter could not complete the memory request. Please try again.",
  });
};

export const aiRouter = {
  deleteMemory: protectedProcedure.handler(async ({ context }) => {
    await purgePersonalAiMemory(context.userId);
    return { memory: await listPersonalAiMemory(context.userId) };
  }),

  exportMemory: protectedProcedure.handler(
    async ({ context }) => await exportPersonalAiMemory(context.userId)
  ),

  forgetMemories: protectedProcedure
    .input(
      z.object({
        memoryIds: z
          .array(z.string().trim().min(1).max(200))
          .min(1)
          .max(AI_MEMORY_BULK_DELETE_LIMIT),
      })
    )
    .handler(async ({ context, input }) => {
      try {
        return await forgetAiMemories({
          memoryIds: input.memoryIds,
          userId: context.userId,
        });
      } catch (error) {
        throw toUserMemoryError(error);
      }
    }),

  forgetMemory: protectedProcedure
    .input(z.object({ memoryId: z.string().trim().min(1) }))
    .handler(async ({ context, input }) => {
      try {
        return await forgetAiMemory({
          memoryId: input.memoryId,
          userId: context.userId,
        });
      } catch (error) {
        throw toUserMemoryError(error);
      }
    }),

  interactMemory: protectedProcedure
    .input(
      z.object({
        request: z.string().trim().min(1).max(AI_MEMORY_REQUEST_MAX_LENGTH),
      })
    )
    .handler(async ({ context, input }) => {
      try {
        const mailboxId = await getBillingMailboxId(context.userId);
        if (!mailboxId) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Connect a mailbox before updating AI memory.",
          });
        }
        const change = await withProductionMailboxOperation(
          mailboxId,
          async () =>
            await requestAiMemoryUpdate({
              mailboxId,
              request: input.request,
              userId: context.userId,
            }),
          context.userId
        );
        return {
          answer: change.answer,
          memory: await listPersonalAiMemory(context.userId),
          summary: change.summary,
        };
      } catch (error) {
        throw toUserMemoryError(error);
      }
    }),

  interpretSearchQuery: protectedProcedure
    .input(
      z.object({
        availableLabels: z
          .array(z.string().trim().min(1).max(120))
          .max(100)
          .optional(),
        category: mailCategorySchema.optional(),
        mailboxId: mailboxIdSchema,
        query: z.string().trim().min(1).max(MAIL_SEARCH_QUERY_MAX_LENGTH),
      })
    )
    .handler(async ({ context, input }) => {
      const mailbox = await assertAccessibleMailbox({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      await assertCanUseAi({
        organizationId: mailbox.organizationId,
        userId: context.userId,
      });

      const requestId = randomUUID();
      const searchModel = resolveBackgroundModel();

      let parsed: ParsedMailSearch;
      try {
        parsed = await parseMailSearchWithAi({
          allowedIsValues:
            mailbox.provider === "managed" ? undefined : ["read", "unread"],
          availableLabels: input.availableLabels ?? [],
          billing: await createMailboxAiBillingContext({
            externalId: `search-interpret:${requestId}`,
            mailboxId: mailbox.id,
            usageKind: "aiChat",
            userId: context.userId,
          }),
          memoryContext: serializeAiAgentContext(
            await loadAiAgentContext({
              agent: "search",
              mailboxId: mailbox.id,
              query: input.query,
              semantic: { billingMailboxId: mailbox.id },
              userId: context.userId,
            })
          ),
          model: searchModel,
          onUsage: (usage) => {
            void reportAiUsage({
              chatId: null,
              completionTokens: usage.completionTokens,
              costUsd: usage.costUsd,
              externalId: `search-interpret:${requestId}`,
              mailboxId: mailbox.id,
              model: searchModel,
              promptTokens: usage.promptTokens,
              promptTokensDetails: {
                cacheWriteTokens: usage.cacheWriteTokens,
                cachedTokens: usage.cachedTokens,
              },
              usageKind: "aiChat",
              userId: context.userId,
            }).catch((error: unknown) => {
              reportError(error, {
                operation: "ai:interpret-search-query:report-usage",
              });
            });
          },
          query: input.query,
        });
      } catch (error) {
        if (error instanceof InvalidMailSearchProposalError) {
          throw new ORPCError("BAD_REQUEST", {
            message: error.message,
          });
        }
        if (
          error instanceof ORPCError &&
          error.status >= 400 &&
          error.status < 500
        ) {
          throw error;
        }
        reportError(error, { operation: "ai:interpret-search-query" });
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "Could not interpret that search right now.",
        });
      }

      const proposal = normalizeStructuredMailSearch({
        filters: parsed.filters,
        text: parsed.freeText,
      });
      const issue = getMailSearchIssue(
        serializeStructuredSearchState(proposal),
        [mailbox.provider],
        input.category,
        { strict: true }
      );
      if (issue !== null) {
        throw new ORPCError("BAD_REQUEST", { message: issue });
      }
      return proposal;
    }),

  learnFromMail: protectedProcedure
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      try {
        return await retryMailboxMemoryBootstrap({
          mailboxId: input.mailboxId,
          userId: context.userId,
        });
      } catch (error) {
        throw toUserMemoryError(error);
      }
    }),

  memories: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        category: z.enum(AI_MEMORY_CATEGORIES).optional(),
        cursor: z.string().trim().min(1).max(1000).optional(),
        limit: z.number().int().min(1).max(50).default(20),
        query: z.string().trim().max(500).optional(),
      })
    )
    .handler(async ({ context, input }) => {
      try {
        return await searchAiMemory({ ...input, userId: context.userId });
      } catch (error) {
        throw toUserMemoryError(error);
      }
    }),

  memory: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ memoryId: z.string().trim().min(1).max(200) }))
    .handler(async ({ context, input }) => {
      try {
        return await readPersonalAiMemory({ ...input, userId: context.userId });
      } catch (error) {
        throw toUserMemoryError(error);
      }
    }),

  resetPersonalization: protectedProcedure.handler(async ({ context }) => {
    await purgePersonalAiMemory(context.userId);
    return { deleted: true };
  }),

  saveMemory: protectedProcedure
    .input(
      z
        .object({
          category: z.enum(AI_MEMORY_CATEGORIES),
          content: z.string().trim().min(1).max(AI_MEMORY_CONTENT_MAX_LENGTH),
          correspondents: z
            .array(z.email().trim().max(320))
            .max(20)
            .default([]),
          memoryId: z.string().trim().min(1).max(200).optional(),
          version: z.number().int().positive().optional(),
        })
        .superRefine((memory, context) => {
          if (
            (memory.memoryId === undefined) !==
            (memory.version === undefined)
          ) {
            context.addIssue({
              code: "custom",
              message: "Reload this memory before saving your changes.",
              path: ["version"],
            });
          }
        })
    )
    .handler(async ({ context, input }) => {
      try {
        return await saveAiMemory({ ...input, userId: context.userId });
      } catch (error) {
        throw toUserMemoryError(error);
      }
    }),

  settings: protectedProcedure
    .route({ method: "GET" })
    .handler(async ({ context }) => await loadSettings(context.userId)),

  suggestReply: protectedProcedure
    .input(replySuggestionInputSchema)
    .handler(requestReplySuggestion),

  updateLearningGuidance: protectedProcedure
    .input(
      z.object({
        activeLearningEnabled: z.boolean(),
        learningPrompt: z.string().max(AI_MEMORY_LEARNING_PROMPT_MAX_LENGTH),
        revision: z.number().int().nonnegative(),
      })
    )
    .handler(async ({ context, input }) => {
      try {
        return await updateAiMemoryScopeConfig({
          activeLearningEnabled: input.activeLearningEnabled,
          learningPrompt: input.learningPrompt,
          revision: input.revision,
          userId: context.userId,
        });
      } catch (error) {
        throw toUserMemoryError(error);
      }
    }),

  updatePersonalization: protectedProcedure
    .input(
      z.object({
        enabled: z.boolean(),
        revision: z.number().int().nonnegative(),
      })
    )
    .handler(async ({ context, input }) => {
      const current = await getPersonalAiMemoryScopeConfig(context.userId);
      const updated = await updateAiMemoryScopeConfig({
        activeLearningEnabled: input.enabled,
        learningPrompt: current.learningPrompt,
        revision: input.revision,
        userId: context.userId,
      });
      return {
        enabled: updated.activeLearningEnabled,
        revision: updated.revision,
      };
    }),

  updatePrivacy: browserSessionProcedure
    .input(z.strictObject({ strictAiPrivacy: z.boolean() }))
    .handler(async ({ context, errors, input }) => {
      const [preferences] = await context.db
        .update(user)
        .set({ strictAiPrivacy: input.strictAiPrivacy, updatedAt: new Date() })
        .where(eq(user.id, context.userId))
        .returning({ strictAiPrivacy: user.strictAiPrivacy });
      if (preferences === undefined) {
        throw errors.NOT_FOUND();
      }
      return { strictAiPrivacy: preferences.strictAiPrivacy ?? false };
    }),
};
