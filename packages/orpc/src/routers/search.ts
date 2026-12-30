import { createMailboxAiBillingContext } from "@quieter/billing/ai-reservation";
import { db } from "@quieter/database/client";
import { organization, semanticIndexRequest } from "@quieter/database/schema";
import { SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES } from "@quieter/mail/search";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { assertAccessibleMailbox } from "../mailbox/service";
import {
  getSearchPayer,
  requestSearchPreparation,
} from "../semantic-index-request";
import {
  readSemanticSearchCoverage,
  searchSemanticHistory,
} from "../semantic-search";
import { mailboxIdSchema, protectedProcedure } from "./base";
import { olderMailProcedures } from "./older-mail";

const readPreparation = async (input: {
  mailboxId: string;
  userId: string;
  kind: "chat" | "mail";
}) => {
  const selectedMailbox = await assertAccessibleMailbox(input);
  const [index] = await db
    .select({
      admittedCount: sql<number>`coalesce(cardinality(${semanticIndexRequest.mailBackfillMessageIds}), 0)`,
      importRequestedAt: semanticIndexRequest.mailImportRequestedAt,
      importedAt: semanticIndexRequest.mailImportedAt,
      lastError: semanticIndexRequest.lastError,
      payer: semanticIndexRequest.preparationPayer,
    })
    .from(semanticIndexRequest)
    .where(
      and(
        eq(semanticIndexRequest.userId, input.userId),
        eq(semanticIndexRequest.mailboxId, input.mailboxId),
        eq(semanticIndexRequest.kind, input.kind)
      )
    )
    .limit(1);
  const coverage = await readSemanticSearchCoverage(input);
  return {
    active: index?.payer !== undefined && index.payer !== null,
    backfillLimitReached:
      input.kind === "mail" &&
      (index?.admittedCount ?? 0) >= SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES,
    canImport: input.kind === "mail" && selectedMailbox.provider === "gmail",
    complete:
      index !== undefined &&
      coverage.complete &&
      (index.importRequestedAt === null || index.importedAt !== null),
    importComplete: index !== undefined && index.importedAt !== null,
    importRequested: index !== undefined && index.importRequestedAt !== null,
    indexedSources: coverage.indexedSources,
    paused: index !== undefined && index.payer === null,
    totalSources: coverage.totalSources,
    waiting:
      index?.payer !== undefined &&
      index.payer !== null &&
      index.lastError !== null,
  };
};

const searchPayerSchema = z.enum(["account", "team", "unlimited"]);

export const searchRouter = {
  ...olderMailProcedures,
  history: protectedProcedure
    .input(
      z.object({
        kind: z.enum(["chat", "mail"]),
        mailboxId: mailboxIdSchema,
        payer: searchPayerSchema,
        query: z.string().trim().min(1).max(2000),
      })
    )
    .handler(
      async ({ context, input, signal }) =>
        await searchSemanticHistory({
          ...input,
          signal,
          userId: context.userId,
        })
    ),
  pause: protectedProcedure
    .input(
      z.object({ kind: z.enum(["chat", "mail"]), mailboxId: mailboxIdSchema })
    )
    .handler(async ({ context, input }) => {
      await assertAccessibleMailbox({ ...input, userId: context.userId });
      const now = new Date();
      await db
        .insert(semanticIndexRequest)
        .values({
          ...input,
          availableAt: now,
          requestedAt: now,
          userId: context.userId,
        })
        .onConflictDoUpdate({
          set: {
            leaseExpiresAt: null,
            leaseToken: null,
            mailImportPageToken: null,
            mailImportPendingIds: [],
            mailImportRequestedAt: null,
            preparationPayer: null,
          },
          target: [
            semanticIndexRequest.userId,
            semanticIndexRequest.mailboxId,
            semanticIndexRequest.kind,
          ],
        });
      return { paused: true };
    }),
  payer: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      await assertAccessibleMailbox({ ...input, userId: context.userId });
      const billing = await createMailboxAiBillingContext({
        externalId: "search-payer",
        mailboxId: input.mailboxId,
        usageKind: "semanticSearch",
        userId: context.userId,
      });
      const payer = getSearchPayer(billing);
      const [team] =
        payer === "team"
          ? await db
              .select({ name: organization.name })
              .from(organization)
              .where(eq(organization.id, billing.organizationId))
              .limit(1)
          : [];
      return { payer, teamName: team?.name };
    }),
  prepare: protectedProcedure
    .input(
      z.object({
        automatic: z.boolean().default(false),
        importRecent: z.boolean().default(false),
        kind: z.enum(["chat", "mail"]),
        mailboxId: mailboxIdSchema,
        payer: searchPayerSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const requested = await requestSearchPreparation({
        ...input,
        userId: context.userId,
      });
      return { requested };
    }),
  status: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({ kind: z.enum(["chat", "mail"]), mailboxId: mailboxIdSchema })
    )
    .handler(
      async ({ context, input }) =>
        await readPreparation({ ...input, userId: context.userId })
    ),
};
