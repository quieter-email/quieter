import {
  createScheduledSendSchema,
  rescheduleSendSchema,
  scheduledSendActionSchema,
  scheduledSendChangeSchema,
  scheduledSendMailboxSchema,
  scheduledSendOperationSchema,
} from "@quieter/mail/scheduled-send";

import {
  cancelScheduledSend,
  countScheduledSends,
  createScheduledSend,
  getScheduledSendByOperation,
  getScheduledSendPreview,
  listScheduledSends,
  recoverScheduledSendAttempt,
  rescheduleSend,
} from "../scheduled-send/service";
import { protectedProcedure } from "./base";

export const scheduledSendsRouter = {
  cancel: protectedProcedure
    .input(scheduledSendChangeSchema)
    .handler(
      async ({ context, input }) =>
        await cancelScheduledSend({ ...input, userId: context.userId })
    ),
  count: protectedProcedure
    .input(scheduledSendMailboxSchema)
    .handler(
      async ({ context, input }) =>
        await countScheduledSends({ ...input, userId: context.userId })
    ),
  create: protectedProcedure
    .input(createScheduledSendSchema)
    .handler(
      async ({ context, input }) =>
        await createScheduledSend({ ...input, userId: context.userId })
    ),
  getByOperation: protectedProcedure
    .input(scheduledSendOperationSchema)
    .handler(
      async ({ context, input }) =>
        await getScheduledSendByOperation({ ...input, userId: context.userId })
    ),
  list: protectedProcedure
    .input(scheduledSendMailboxSchema)
    .handler(
      async ({ context, input }) =>
        await listScheduledSends({ ...input, userId: context.userId })
    ),
  preview: protectedProcedure
    .route({ method: "GET" })
    .input(scheduledSendActionSchema)
    .handler(
      async ({ context, input }) =>
        await getScheduledSendPreview({ ...input, userId: context.userId })
    ),
  recoverAttempt: protectedProcedure
    .input(scheduledSendOperationSchema)
    .handler(
      async ({ context, input }) =>
        await recoverScheduledSendAttempt({ ...input, userId: context.userId })
    ),
  reschedule: protectedProcedure
    .input(rescheduleSendSchema)
    .handler(
      async ({ context, input }) =>
        await rescheduleSend({ ...input, userId: context.userId })
    ),
};
