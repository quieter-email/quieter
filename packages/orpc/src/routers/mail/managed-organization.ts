import { managedMailboxRuleDefinitionSchema } from "@quieter/mail/mailbox-organization";
import { z } from "zod";

import { withMailUpdate } from "../../mail-updates";
import {
  listManagedLabelCounts,
  reorderManagedLabels,
} from "../../managed-mail/labels/service";
import {
  cancelManagedRuleBackfill,
  createManagedRule,
  deleteManagedRule,
  getManagedRuleBackfill,
  listManagedRules,
  previewManagedRule,
  reorderManagedRules,
  listManagedRuleBackfills,
  previewManagedRuleBackfill,
  setManagedRuleEnabled,
  startManagedRuleBackfill,
  updateManagedRule,
} from "../../managed-mail/rules/service";
import { mailboxIdSchema, protectedProcedure } from "../base";

export const managedOrganizationMailRouter = {
  cancelManagedRuleBackfill: protectedProcedure
    .input(
      z.object({
        backfillId: z.string().trim().min(1),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await cancelManagedRuleBackfill({ ...input, userId: context.userId })
    ),
  createManagedRule: protectedProcedure
    .input(
      z.object({
        definition: managedMailboxRuleDefinitionSchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await createManagedRule({ ...input, userId: context.userId })
    ),
  deleteManagedRule: protectedProcedure
    .input(
      z.object({
        expectedRevision: z.string().min(1),
        mailboxId: mailboxIdSchema,
        ruleId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await deleteManagedRule({
          ...input,
          reviewedRuleSetRevision: context.reviewedRuleSetRevision,
          userId: context.userId,
        })
    ),
  getManagedRuleBackfill: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        backfillId: z.string().trim().min(1),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await getManagedRuleBackfill({ ...input, userId: context.userId })
    ),
  listManagedLabelCounts: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(
      async ({ context, input }) =>
        await listManagedLabelCounts({ ...input, userId: context.userId })
    ),
  listManagedRuleBackfills: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(
      async ({ context, input }) =>
        await listManagedRuleBackfills({ ...input, userId: context.userId })
    ),
  listManagedRules: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(
      async ({ context, input }) =>
        await listManagedRules({ ...input, userId: context.userId })
    ),
  previewManagedRule: protectedProcedure
    .input(
      z.object({
        definition: managedMailboxRuleDefinitionSchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await previewManagedRule({ ...input, userId: context.userId })
    ),
  previewManagedRuleBackfill: protectedProcedure
    .input(
      z.object({
        mailboxId: mailboxIdSchema,
        retryBackfillId: z.string().trim().min(1).optional(),
        ruleId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await previewManagedRuleBackfill({ ...input, userId: context.userId })
    ),
  reorderManagedLabels: protectedProcedure
    .input(
      z.object({
        labelIds: z.array(z.string().trim().min(1)),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(
      withMailUpdate(
        async ({ context, input }) =>
          await reorderManagedLabels({ ...input, userId: context.userId }),
        "labels.changed"
      )
    ),
  reorderManagedRules: protectedProcedure
    .input(
      z.object({
        mailboxId: mailboxIdSchema,
        ruleIds: z.array(z.string().trim().min(1)),
      })
    )
    .handler(
      async ({ context, input }) =>
        await reorderManagedRules({
          ...input,
          reviewedRuleSetRevision: context.reviewedRuleSetRevision,
          userId: context.userId,
        })
    ),
  setManagedRuleEnabled: protectedProcedure
    .input(
      z.object({
        enabled: z.boolean(),
        expectedRevision: z.string().min(1),
        mailboxId: mailboxIdSchema,
        ruleId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await setManagedRuleEnabled({
          ...input,
          reviewedRuleSetRevision: context.reviewedRuleSetRevision,
          userId: context.userId,
        })
    ),
  startManagedRuleBackfill: protectedProcedure
    .input(
      z.object({
        cutoff: z.date().optional(),
        expectedCount: z.number().int().nonnegative(),
        expectedRevision: z.string().min(1),
        mailboxId: mailboxIdSchema,
        retryBackfillId: z.string().trim().min(1).optional(),
        ruleId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await startManagedRuleBackfill({ ...input, userId: context.userId })
    ),
  updateManagedRule: protectedProcedure
    .input(
      z.object({
        definition: managedMailboxRuleDefinitionSchema,
        expectedRevision: z.string().min(1),
        mailboxId: mailboxIdSchema,
        ruleId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await updateManagedRule({
          ...input,
          reviewedRuleSetRevision: context.reviewedRuleSetRevision,
          userId: context.userId,
        })
    ),
};
