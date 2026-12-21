import { scheduleMailActionTitle } from "../mail-agent/action-titles";
import { mailAgentInputs, quickActionInputs } from "../mail-agent/contracts";
import {
  createQuickMailAction,
  deleteMailAction,
  listMailActions,
  retryMailActionRun,
  updateQuickMailAction,
} from "../mail-agent/quick-actions";
import {
  activateMailAgent,
  clearMailAgentSettings,
  enqueueManualMailAgentRun,
  getMailAgentRunHistory,
  getMailAgentSettings,
  getMailAgentThreadResults,
  pauseMailAgent,
  reviewMailAgent,
} from "../mail-agent/service";
import { protectedProcedure } from "./base";

export const mailAgentRouter = {
  activate: protectedProcedure
    .input(mailAgentInputs.activate)
    .handler(
      async ({ context, input }) =>
        await activateMailAgent({ ...input, userId: context.userId })
    ),
  create: protectedProcedure
    .input(quickActionInputs.create)
    .handler(async ({ context, input }) => {
      const { id, titleWork } = await createQuickMailAction({
        mcpAccess: context.mcpAccess,
        ...input,
        signal: context.signal,
        userId: context.userId,
      });
      if (titleWork) {
        await scheduleMailActionTitle(context.scheduleBackgroundTask, {
          ...titleWork,
          mailboxId: input.mailboxId,
          userId: context.userId,
        });
      }
      return { id };
    }),
  deleteAction: protectedProcedure
    .input(quickActionInputs.deleteAction)
    .handler(async ({ context, input }) => {
      await deleteMailAction({ ...input, userId: context.userId });
    }),
  discardReview: protectedProcedure
    .input(mailAgentInputs.discardReview)
    .handler(
      async ({ context, input }) =>
        await clearMailAgentSettings({
          ...input,
          kind: "discardReview",
          userId: context.userId,
        })
    ),
  get: protectedProcedure
    .route({ method: "GET" })
    .input(mailAgentInputs.get)
    .handler(
      async ({ context, input }) =>
        await getMailAgentSettings({ ...input, userId: context.userId })
    ),
  history: protectedProcedure
    .route({ method: "GET" })
    .input(mailAgentInputs.history)
    .handler(
      async ({ context, input }) =>
        await getMailAgentRunHistory({ ...input, userId: context.userId })
    ),
  list: protectedProcedure
    .route({ method: "GET" })
    .input(quickActionInputs.list)
    .handler(
      async ({ context, input }) =>
        await listMailActions({
          ...input,
          mcpAccess: context.mcpAccess,
          userId: context.userId,
        })
    ),
  pause: protectedProcedure
    .input(mailAgentInputs.pause)
    .handler(
      async ({ context, input }) =>
        await pauseMailAgent({ ...input, userId: context.userId })
    ),
  remove: protectedProcedure.input(mailAgentInputs.remove).handler(
    async ({ context, input }) =>
      await clearMailAgentSettings({
        ...input,
        kind: "remove",
        userId: context.userId,
      })
  ),
  retry: protectedProcedure.input(quickActionInputs.retry).handler(
    async ({ context, input }) =>
      await retryMailActionRun({
        ...input,
        mcpAccess: context.mcpAccess,
        userId: context.userId,
      })
  ),
  review: protectedProcedure.input(mailAgentInputs.review).handler(
    async ({ context, input }) =>
      await reviewMailAgent({
        ...input,
        signal: context.signal,
        userId: context.userId,
      })
  ),
  run: protectedProcedure.input(mailAgentInputs.run).handler(
    async ({ context, input }) =>
      await enqueueManualMailAgentRun({
        ...input,
        signal: context.signal,
        userId: context.userId,
      })
  ),
  threadResults: protectedProcedure
    .route({ method: "GET" })
    .input(mailAgentInputs.threadResults)
    .handler(
      async ({ context, input }) =>
        await getMailAgentThreadResults({ ...input, userId: context.userId })
    ),
  update: protectedProcedure
    .input(quickActionInputs.update)
    .handler(async ({ context, input }) => {
      const { titleWork } = await updateQuickMailAction({
        mcpAccess: context.mcpAccess,
        ...input,
        signal: context.signal,
        userId: context.userId,
      });
      if (titleWork) {
        await scheduleMailActionTitle(context.scheduleBackgroundTask, {
          ...titleWork,
          mailboxId: input.mailboxId,
          userId: context.userId,
        });
      }
    }),
};
