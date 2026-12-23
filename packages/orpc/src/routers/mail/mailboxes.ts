import { ORPCError } from "@orpc/server";
import { filterMcpMailboxes } from "@quieter/auth/mcp";
import { db } from "@quieter/database/client";
import { user } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { getRequestHeaders } from "../../context";
import type { OrpcContext } from "../../context";
import {
  createMailUpdateConnection,
  listMailUpdateRecipients,
  notifyMailboxAccess,
} from "../../mail-updates";
import { deleteManagedMailbox } from "../../mailbox/deletion";
import {
  changeManagedMailboxAccess,
  createManagedMailbox,
  createManagedMailboxInputSchema,
  getManagedMailboxDetails,
  listDomainCatchAllTargets,
  listManagedMailboxAdministration,
  managedMailboxAccessGrantSchema,
  updateManagedMailbox,
} from "../../mailbox/managed-grants";
import {
  mailboxAutomationPreferenceKeySchema,
  mailboxPreferenceKeySchema,
} from "../../mailbox/preference-values";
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
import { hasPlatformOperationsAccess } from "../../operations-access";
import {
  backfillApiMessagesForManagedMailbox,
  createManagedMailboxForApiMessage,
} from "../../organization-api-mail";
import {
  getPersonalGmailStatus,
  switchPersonalGmail,
} from "../../personal-gmail/ownership";
import {
  reviewPersonalGmail,
  verifyPersonalGmailReview,
} from "../../personal-gmail/review";
import { attachMailboxPictures } from "../../sender-pictures";
import {
  browserSessionProcedure,
  mailboxIdSchema,
  mailboxSwitcherOrderSchema,
  protectedProcedure,
  setupProcedure,
} from "../base";
import { personalInboxProcedures } from "./personal-inbox";

const assertProductionOrigin = (context: OrpcContext) => {
  const url = serverEnv.BETTER_AUTH_URL;
  if (
    !url ||
    getRequestHeaders(context).get("origin") !== new URL(url).origin
  ) {
    throw new ORPCError("FORBIDDEN");
  }
};

export const mailboxProcedures = {
  ...personalInboxProcedures,
  changeManagedMailboxAccess: protectedProcedure
    .input(
      z.object({
        grant: managedMailboxAccessGrantSchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const { affectedUserIds, ...result } = await changeManagedMailboxAccess({
        ...input,
        userId: context.userId,
      });
      await notifyMailboxAccess(context, affectedUserIds);
      return result;
    }),
  createManagedMailbox: setupProcedure
    .input(createManagedMailboxInputSchema)
    .handler(async ({ context, input }) => {
      const { affectedUserIds, mailboxId } = await createManagedMailbox({
        ...input,
        userId: context.userId,
      });
      await notifyMailboxAccess(context, affectedUserIds);
      return { mailboxId };
    }),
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
  getGmailMailboxPreferences: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      const { getGmailMailboxPreferences } =
        await import("../../mail-automation/settings");
      return await getGmailMailboxPreferences({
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
        mcpAccess: context.mcpAccess,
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
      const { mcpAccess } = context;
      let { groups } = mailboxState;
      if (mcpAccess !== undefined && mcpAccess.mailboxes.kind !== "all") {
        const allowed = filterMcpMailboxes(
          mcpAccess,
          groups.flatMap(({ mailboxes }) => mailboxes)
        );
        const ids = new Set(allowed.map(({ id }) => id));
        groups = groups
          .map((group) => ({
            ...group,
            mailboxes: group.mailboxes.filter(({ id }) => ids.has(id)),
          }))
          .filter(({ mailboxes }) => mailboxes.length > 0);
      }
      const orderedGroups = applyMailboxSwitcherOrder(
        groups,
        mailboxPreferences.mailboxSwitcherOrder
      );
      const allMailboxes: MailboxListItem[] = orderedGroups.flatMap(
        (group) => group.mailboxes
      );
      if (context.mcpUser === undefined) {
        await attachMailboxPictures(allMailboxes);
      }
      return {
        defaultMailboxId: resolveDefaultMailboxId(
          allMailboxes,
          mailboxPreferences.defaultMailboxId
        ),
        groups: orderedGroups,
        ...(mcpAccess || mailboxState.nextExpiry === undefined
          ? {}
          : {
              refreshAfterMs: Math.max(
                1000,
                mailboxState.nextExpiry - Date.now()
              ),
            }),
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
  personalGmailStatus: browserSessionProcedure
    .input(
      z.strictObject({
        mailboxId: mailboxIdSchema,
        reviewRequestId: z.uuid().optional(),
      })
    )
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      if (input.reviewRequestId) {
        assertProductionOrigin(context);
      }
      const status = await getPersonalGmailStatus({
        mailboxId: input.mailboxId,
        userId: context.userId,
      });
      if (!status) {
        return null;
      }
      const review =
        input.reviewRequestId &&
        status.availableBuildId &&
        !status.blockers.length
          ? await reviewPersonalGmail(context, input.mailboxId, {
              buildId: status.availableBuildId,
              expectedEpoch: status.epoch,
              requestId: input.reviewRequestId,
            })
          : null;
      if (
        review !== null &&
        !(await hasPlatformOperationsAccess(context.userId))
      ) {
        return null;
      }
      return { ...status, review };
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
  setGmailMailboxPreference: protectedProcedure
    .input(
      z.object({
        enabled: z.boolean().nullable(),
        key: mailboxAutomationPreferenceKeySchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      const { setGmailMailboxPreference } =
        await import("../../mail-automation/settings");
      const result = await setGmailMailboxPreference({
        ...input,
        userId: context.userId,
      });
      if (input.key === "importantMailEnabled") {
        await notifyMailboxAccess(context, [context.userId]);
      }
      return result;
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
      if (input.key === "importantMailEnabled") {
        await notifyMailboxAccess(
          context,
          await listMailUpdateRecipients(result.mailboxId, context.db)
        );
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
  switchPersonalGmail: browserSessionProcedure
    .input(
      z.strictObject({
        buildId: z
          .string()
          .regex(/^[a-f0-9]{40}$/u)
          .nullable(),
        expectedEpoch: z.int().nonnegative(),
        mailboxId: mailboxIdSchema,
        requestId: z.uuid(),
        reviewDigest: z
          .string()
          .regex(/^[a-f0-9]{64}$/u)
          .optional(),
        target: z.enum(["production", "staging"]),
      })
    )
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      assertProductionOrigin(context);
      const { reviewDigest, ...request } = input;
      if (request.target === "staging" && !reviewDigest) {
        throw new ORPCError("FORBIDDEN");
      }
      return await switchPersonalGmail(
        { ...request, userId: context.userId },
        async () =>
          await verifyPersonalGmailReview(
            context,
            request.mailboxId,
            {
              buildId: request.buildId,
              expectedEpoch: request.expectedEpoch,
              requestId: request.requestId,
            },
            reviewDigest
          )
      );
    }),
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
      // Hidden archives have no position in a drag operation.
      const visibleGroups = mailboxState.groups.map((group) => {
        const submitted = new Set(input.mailboxIdsByGroupId[group.id]);
        return {
          ...group,
          mailboxes: group.mailboxes.filter(
            (item) => !item.archived || submitted.has(item.id)
          ),
        };
      });
      const canonicalOrder = canonicalizeMailboxSwitcherOrder(
        visibleGroups,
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
