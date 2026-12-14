import { z } from "zod";

import { getGmailMailActivity } from "../gmail-mail-activity";
import { assertUserCanManageOrganizationSettings } from "../mail-domain/service";
import { notifyMailboxAccess } from "../mail-updates";
import { mailboxPreferenceKeySchema } from "../mailbox/preference-values";
import {
  getOrganizationMailDeliveryMetrics,
  getOrganizationMailTrackingSettings,
  listOrganizationMailRecipientSuppressions,
  listOrganizationMailSuppressionAudit,
  reconcileOrganizationMailDeliveryRecipients,
  setOrganizationMailTrackingSettings,
  suppressOrganizationMailRecipient,
  unsuppressOrganizationMailRecipient,
} from "../organization-mail-delivery";
import {
  createOrganizationDivision,
  deleteOrganizationDivision,
  listOrganizationDivisions,
  setOrganizationDivisionMember,
  updateOrganizationDivision,
} from "../organization/divisions";
import {
  getOrganizationMailboxPreferences,
  setOrganizationMailboxPreference,
} from "../organization/mailbox-preferences";
import { browserSessionProcedure, protectedProcedure } from "./base";

const recipientSchema = z.string().trim().pipe(z.email().max(320));
const organizationIdSchema = z.string().trim().min(1);
const mailActivityRangeSchema = z.enum(["7d", "30d"]);

const getMailActivityRange = (
  range: z.infer<typeof mailActivityRangeSchema>
) => {
  const to = new Date();
  const from = new Date(to);
  from.setUTCHours(0, 0, 0, 0);
  from.setUTCDate(from.getUTCDate() - (range === "7d" ? 6 : 29));
  return { from, to };
};

export const organizationRouter = {
  createDivision: protectedProcedure
    .input(
      z.object({
        description: z.string().trim().max(500).nullable().optional(),
        name: z.string().trim().min(1).max(80),
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await createOrganizationDivision({ ...input, userId: context.userId })
    ),
  deleteDivision: protectedProcedure
    .input(z.object({ divisionId: z.string().trim().min(1) }))
    .handler(async ({ context, input }) => {
      const { affectedUserIds, ...result } = await deleteOrganizationDivision({
        ...input,
        userId: context.userId,
      });
      await notifyMailboxAccess(context, affectedUserIds);
      return result;
    }),
  getGmailMailActivity: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        mailboxId: z.string().trim().min(1),
        organizationId: organizationIdSchema,
        range: mailActivityRangeSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await getGmailMailActivity({
          ...getMailActivityRange(input.range),
          mailboxId: input.mailboxId,
          organizationId: input.organizationId,
          userId: context.userId,
        })
    ),
  getMailDeliveryMetrics: protectedProcedure
    .route({ method: "GET" })
    .input(
      z
        .object({
          from: z.coerce.date().optional(),
          mailboxId: z.string().trim().min(1).optional(),
          organizationId: organizationIdSchema,
          range: mailActivityRangeSchema.optional(),
          to: z.coerce.date().optional(),
          transactionalOnly: z.boolean().optional(),
        })
        .refine(
          (input) =>
            input.transactionalOnly !== true || input.mailboxId === undefined,
          "Choose a mailbox or transactional email."
        )
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      const { from, to } =
        input.range === undefined ? input : getMailActivityRange(input.range);
      const metrics = await getOrganizationMailDeliveryMetrics({
        from,
        mailboxId: input.mailboxId,
        organizationId: input.organizationId,
        to,
        transactionalOnly: input.transactionalOnly,
      });
      return { ...metrics, to: to ?? new Date() };
    }),
  getMailTrackingSettings: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ organizationId: organizationIdSchema }))
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return await getOrganizationMailTrackingSettings(input);
    }),
  getMailboxPreferences: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ organizationId: organizationIdSchema }))
    .handler(
      async ({ context, input }) =>
        await getOrganizationMailboxPreferences({
          ...input,
          userId: context.userId,
        })
    ),
  listDivisions: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ organizationId: z.string().trim().min(1) }))
    .handler(
      async ({ context, input }) =>
        await listOrganizationDivisions({ ...input, userId: context.userId })
    ),
  listMailRecipientSuppressions: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        limit: z.number().int().min(1).max(500).optional(),
        organizationId: organizationIdSchema,
        recipient: z.string().trim().pipe(z.email().max(320)).optional(),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return await listOrganizationMailRecipientSuppressions(input);
    }),
  listMailSuppressionAudit: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        limit: z.number().int().min(1).max(500).optional(),
        organizationId: organizationIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return await listOrganizationMailSuppressionAudit(input);
    }),
  reconcileMailMessageDelivery: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        providerMessageId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return await reconcileOrganizationMailDeliveryRecipients(input);
    }),
  sendTestEmail: browserSessionProcedure
    .input(
      z.strictObject({
        domainId: z.string().trim().min(1),
        idempotencyKey: z.uuid(),
        organizationId: organizationIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const { sendOrganizationTestEmail } =
        await import("../organization-test-email");
      return await sendOrganizationTestEmail({
        ...input,
        userId: context.userId,
      });
    }),
  setDivisionMember: protectedProcedure
    .input(
      z.object({
        divisionId: z.string().trim().min(1),
        included: z.boolean(),
        memberId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      const { affectedUserIds, ...result } =
        await setOrganizationDivisionMember({
          ...input,
          userId: context.userId,
        });
      await notifyMailboxAccess(context, affectedUserIds);
      return result;
    }),
  setMailTrackingSettings: protectedProcedure
    .input(
      z.object({
        allowPerSendOverride: z.boolean().optional(),
        openTrackingEnabled: z.boolean().optional(),
        organizationId: organizationIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return await setOrganizationMailTrackingSettings({
        actorUserId: context.userId,
        ...input,
      });
    }),
  setMailboxPreference: protectedProcedure
    .input(
      z.object({
        enabled: z.boolean(),
        key: mailboxPreferenceKeySchema,
        organizationId: organizationIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const { affectedUserIds, ...result } =
        await setOrganizationMailboxPreference({
          ...input,
          userId: context.userId,
        });
      await notifyMailboxAccess(context, affectedUserIds);
      return result;
    }),
  suppressMailRecipient: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        recipient: recipientSchema,
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return await suppressOrganizationMailRecipient({
        actorUserId: context.userId,
        ...input,
      });
    }),
  unsuppressMailRecipient: protectedProcedure
    .input(
      z.object({
        organizationId: organizationIdSchema,
        recipient: recipientSchema,
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return await unsuppressOrganizationMailRecipient({
        actorUserId: context.userId,
        ...input,
      });
    }),
  updateDivision: protectedProcedure
    .input(
      z.object({
        description: z.string().trim().max(500).nullable().optional(),
        divisionId: z.string().trim().min(1),
        name: z.string().trim().min(1).max(80).optional(),
        position: z.number().int().nonnegative().optional(),
      })
    )
    .handler(
      async ({ context, input }) =>
        await updateOrganizationDivision({ ...input, userId: context.userId })
    ),
};
