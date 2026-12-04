import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { user } from "@quieter/database/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

import {
  createMailUpdateConnection,
  notifyMailboxAccess,
} from "../../mail-updates";
import { deleteManagedMailbox } from "../../mailbox/deletion";
import {
  createManagedMailbox,
  createManagedMailboxInputSchema,
  getManagedMailboxDetails,
  listDomainCatchAllTargets,
  listManagedMailboxAdministration,
  removeManagedMailboxDivisionGrant,
  removeManagedMailboxGrant,
  setManagedMailboxAccessMode,
  setManagedMailboxDivisionGrant,
  setManagedMailboxGrant,
  updateManagedMailbox,
} from "../../mailbox/managed-grants";
import { mailboxPreferenceKeySchema } from "../../mailbox/preference-values";
import { setManagedMailboxPreference } from "../../mailbox/preference-writes";
import {
  applyMailboxSwitcherOrder,
  canonicalizeMailboxSwitcherOrder,
  getUserMailboxPreferences,
  resolveDefaultMailboxId,
} from "../../mailbox/preferences";
import {
  assertAccessibleMailbox,
  disconnectGmailMailbox,
  listAccessibleGmailUnreadCounts,
  listAccessibleMailboxState,
  moveGmailMailbox,
  startGmailOAuth,
  updateGmailMailboxDisplayName,
} from "../../mailbox/service";
import type { MailboxListItem } from "../../mailbox/types";
import {
  backfillApiMessagesForManagedMailbox,
  createManagedMailboxForApiMessage,
} from "../../organization-api-mail";
import {
  mailboxIdSchema,
  mailboxSwitcherOrderSchema,
  protectedProcedure,
  setupProcedure,
} from "../base";

export const mailboxProcedures = {
  createManagedMailbox: setupProcedure
    .input(createManagedMailboxInputSchema)
    .handler(
      async ({ context, input }) =>
        await createManagedMailbox({ ...input, userId: context.userId })
    ),
  createManagedMailboxForApiMessage: protectedProcedure
    .input(
      z.object({
        mailboxId: mailboxIdSchema,
        messageId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await createManagedMailboxForApiMessage({
          ...input,
          userId: context.userId,
        })
    ),
  createUpdateConnection: protectedProcedure.handler(
    async ({ context }) => await createMailUpdateConnection(context.userId)
  ),
  deleteManagedMailbox: protectedProcedure
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(
      async ({ context, input }) =>
        await deleteManagedMailbox({ ...input, userId: context.userId })
    ),
  disconnectMailbox: protectedProcedure
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      const result = await disconnectGmailMailbox({
        ...input,
        userId: context.userId,
      });
      await notifyMailboxAccess(context, [context.userId]);
      return result;
    }),
  dismissGmailUsefulDetail: protectedProcedure
    .input(
      z.object({ id: z.string().trim().min(1), mailboxId: mailboxIdSchema })
    )
    .handler(async ({ context, input }) => {
      const { dismissGmailUsefulDetail } =
        await import("../../gmail-useful-details/compatibility");
      return await dismissGmailUsefulDetail({
        ...input,
        userId: context.userId,
      });
    }),
  getMailboxVerificationCodeExtraction: protectedProcedure
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      await assertAccessibleMailbox({ ...input, userId: context.userId });
      const { getMailboxVerificationCodeExtraction } =
        await import("../../mail-automation/settings");
      return await getMailboxVerificationCodeExtraction(input.mailboxId);
    }),
  getManagedMailboxDetails: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(
      async ({ context, input }) =>
        await getManagedMailboxDetails({ ...input, userId: context.userId })
    ),
  listDomainCatchAllTargets: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        domainId: z.string().trim().min(1),
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await listDomainCatchAllTargets({ ...input, userId: context.userId })
    ),
  listGmailThreadUsefulDetails: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        gmailThreadId: z.string().trim().min(1),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const { listGmailThreadUsefulDetails } =
        await import("../../gmail-useful-details/compatibility");
      return await listGmailThreadUsefulDetails({
        ...input,
        userId: context.userId,
      });
    }),
  listGmailUnreadCounts: protectedProcedure.route({ method: "GET" }).handler(
    async ({ context }) =>
      await listAccessibleGmailUnreadCounts({
        signal: context.signal,
        userId: context.userId,
      })
  ),
  listGmailUsefulDetails: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      const { listGmailUsefulDetails } =
        await import("../../gmail-useful-details/compatibility");
      return await listGmailUsefulDetails({ ...input, userId: context.userId });
    }),
  listMailboxes: protectedProcedure
    .route({ method: "GET" })
    .handler(async ({ context }) => {
      const [mailboxPreferences, mailboxState] = await Promise.all([
        getUserMailboxPreferences(context.userId),
        listAccessibleMailboxState({ userId: context.userId }),
      ]);
      const orderedGroups = applyMailboxSwitcherOrder(
        mailboxState.groups,
        mailboxPreferences.mailboxSwitcherOrder
      );
      const allMailboxes: MailboxListItem[] = orderedGroups.flatMap(
        (group) => group.mailboxes
      );
      return {
        defaultMailboxId: resolveDefaultMailboxId(
          allMailboxes,
          mailboxPreferences.defaultMailboxId
        ),
        groups: orderedGroups,
      };
    }),
  listManagedMailboxAdministration: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ organizationId: z.string().trim().min(1) }))
    .handler(
      async ({ context, input }) =>
        await listManagedMailboxAdministration({
          ...input,
          userId: context.userId,
        })
    ),
  listVerificationCodes: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.union([
        z.object({
          mailboxId: mailboxIdSchema,
          threadIds: z.array(z.string().trim().min(1)).max(100),
        }),
        z.object({
          mailboxId: mailboxIdSchema,
          messageIds: z.array(z.string().trim().min(1)).max(100),
        }),
      ])
    )
    .handler(async ({ context, input }) => {
      const { listVerificationCodes } =
        await import("../../verification-codes");
      return await listVerificationCodes({
        mailboxId: input.mailboxId,
        scope:
          "threadIds" in input
            ? { mode: "threads", threadIds: input.threadIds }
            : { messageIds: input.messageIds, mode: "messages" },
        userId: context.userId,
      });
    }),
  moveGmailMailbox: protectedProcedure
    .input(
      z.object({
        mailboxId: mailboxIdSchema,
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await moveGmailMailbox({ ...input, userId: context.userId })
    ),
  removeManagedMailboxDivisionGrant: protectedProcedure
    .input(
      z.object({
        divisionId: z.string().trim().min(1),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const { affectedUserIds, ...result } =
        await removeManagedMailboxDivisionGrant({
          ...input,
          userId: context.userId,
        });
      await notifyMailboxAccess(context, affectedUserIds);
      return result;
    }),
  removeManagedMailboxGrant: protectedProcedure
    .input(
      z.object({
        mailboxId: mailboxIdSchema,
        userId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      const result = await removeManagedMailboxGrant({
        mailboxId: input.mailboxId,
        targetUserId: input.userId,
        userId: context.userId,
      });
      await notifyMailboxAccess(context, [input.userId]);
      return result;
    }),
  setDefaultMailbox: protectedProcedure
    .input(z.object({ mailboxId: mailboxIdSchema.nullable() }))
    .handler(async ({ context, input }) => {
      if (input.mailboxId !== null && input.mailboxId.length > 0) {
        const mailboxState = await listAccessibleMailboxState({
          userId: context.userId,
        });
        if (
          !mailboxState.groups.some((group) =>
            group.mailboxes.some((record) => record.id === input.mailboxId)
          )
        ) {
          throw new ORPCError("NOT_FOUND", { message: "Mailbox not found." });
        }
      }
      await db
        .update(user)
        .set({ defaultMailboxId: input.mailboxId, updatedAt: new Date() })
        .where(eq(user.id, context.userId));
      await notifyMailboxAccess(context, [context.userId]);
      return { defaultMailboxId: input.mailboxId };
    }),
  setGmailAutoLabeling: protectedProcedure
    .input(z.object({ enabled: z.boolean(), mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      const { setGmailAutoLabeling } =
        await import("../../gmail-auto-label/settings");
      return await setGmailAutoLabeling({ ...input, userId: context.userId });
    }),
  setGmailUsefulDetailFeedback: protectedProcedure
    .input(
      z.object({
        feedback: z.enum(["not_useful", "useful"]),
        id: z.string().trim().min(1),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const { setGmailUsefulDetailFeedback } =
        await import("../../gmail-useful-details/compatibility");
      return await setGmailUsefulDetailFeedback({
        ...input,
        userId: context.userId,
      });
    }),
  setGmailUsefulDetails: protectedProcedure
    .input(z.object({ enabled: z.boolean(), mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      const { setGmailUsefulDetails } =
        await import("../../gmail-useful-details/compatibility");
      return await setGmailUsefulDetails({ ...input, userId: context.userId });
    }),
  setMailboxVerificationCodeExtraction: protectedProcedure
    .input(z.object({ enabled: z.boolean(), mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      const { setMailboxVerificationCodeExtraction } =
        await import("../../mail-automation/settings");
      return await setMailboxVerificationCodeExtraction({
        ...input,
        userId: context.userId,
      });
    }),
  setManagedMailboxAccessMode: protectedProcedure
    .input(
      z.object({
        accessMode: z.enum(["private", "shared"]),
        mailboxId: mailboxIdSchema,
        ownerUserId: z.string().trim().min(1).nullish(),
      })
    )
    .handler(async ({ context, input }) => {
      const { affectedUserIds, ...result } = await setManagedMailboxAccessMode({
        ...input,
        userId: context.userId,
      });
      await notifyMailboxAccess(context, affectedUserIds);
      return result;
    }),
  setManagedMailboxDivisionGrant: protectedProcedure
    .input(
      z.object({
        divisionId: z.string().trim().min(1),
        mailboxId: mailboxIdSchema,
        role: z.enum(["reader", "responder", "manager"]),
      })
    )
    .handler(async ({ context, input }) => {
      const { affectedUserIds, ...result } =
        await setManagedMailboxDivisionGrant({
          ...input,
          userId: context.userId,
        });
      await notifyMailboxAccess(context, affectedUserIds);
      return result;
    }),
  setManagedMailboxGrant: protectedProcedure
    .input(
      z.object({
        mailboxId: mailboxIdSchema,
        role: z.enum(["reader", "responder", "manager"]),
        userId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      const result = await setManagedMailboxGrant({
        mailboxId: input.mailboxId,
        role: input.role,
        targetUserId: input.userId,
        userId: context.userId,
      });
      await notifyMailboxAccess(context, [input.userId]);
      return result;
    }),
  setManagedMailboxPreference: protectedProcedure
    .input(
      z.object({
        enabled: z.boolean().nullable(),
        key: mailboxPreferenceKeySchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const result = await setManagedMailboxPreference({
        ...input,
        userId: context.userId,
      });
      if (input.key === "includeApiSentMessages" && input.enabled !== false) {
        await backfillApiMessagesForManagedMailbox({
          mailboxId: result.mailboxId,
        });
      }
      return result;
    }),
  startGmailConnection: setupProcedure
    .input(
      z.object({
        capability: z.literal("calendar").optional(),
        loginHint: z.email().optional(),
        mailboxId: mailboxIdSchema.optional(),
        organizationId: z.string().trim().min(1).optional(),
        returnTo: z.string().trim().optional(),
      })
    )
    .handler(
      async ({ context, input }) =>
        await startGmailOAuth({ ...input, userId: context.userId })
    ),
  updateGmailMailboxDisplayName: protectedProcedure
    .input(
      z.object({
        displayName: z.string().trim().max(120).nullable(),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await updateGmailMailboxDisplayName({
          ...input,
          userId: context.userId,
        })
    ),
  updateMailboxSwitcherOrder: protectedProcedure
    .input(mailboxSwitcherOrderSchema)
    .handler(async ({ context, input }) => {
      const mailboxState = await listAccessibleMailboxState({
        userId: context.userId,
      });
      const canonicalOrder = canonicalizeMailboxSwitcherOrder(
        mailboxState.groups,
        input
      );
      await db
        .update(user)
        .set({ mailboxSwitcherOrder: canonicalOrder, updatedAt: new Date() })
        .where(eq(user.id, context.userId));
      return { mailboxSwitcherOrder: canonicalOrder };
    }),
  updateManagedMailbox: protectedProcedure
    .input(
      z.object({
        displayName: z.string().trim().max(120).nullable().optional(),
        divisionId: z.string().trim().min(1).nullable().optional(),
        includeApiSentMessages: z.boolean().optional(),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const result = await updateManagedMailbox({
        ...input,
        userId: context.userId,
      });
      if (input.includeApiSentMessages === true) {
        await backfillApiMessagesForManagedMailbox({
          mailboxId: input.mailboxId,
        });
      }
      return result;
    }),
};
