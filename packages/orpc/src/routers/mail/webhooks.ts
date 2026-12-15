import { z } from "zod";

import {
  listMailWebhooks,
  setMailWebhook,
  testMailWebhook,
  webhookFields,
  webhookProvider,
} from "../../mail-webhooks/settings";
import { browserSessionProcedure, mailboxIdSchema } from "../base";

const destination = z.object({
  mailboxId: mailboxIdSchema,
  provider: webhookProvider,
});

export const mailWebhookProcedures = {
  listMailWebhooks: browserSessionProcedure
    .route({ method: "GET" })
    .input(destination.pick({ mailboxId: true }))
    .handler(
      async ({ context, input }) =>
        await listMailWebhooks({ ...input, userId: context.userId })
    ),
  setMailWebhook: browserSessionProcedure
    .input(
      destination.extend({
        fields: webhookFields.optional(),
        url: z.string().trim().max(512).nullish(),
      })
    )
    .handler(
      async ({ context, input }) =>
        await setMailWebhook({ ...input, userId: context.userId })
    ),
  testMailWebhook: browserSessionProcedure
    .input(destination)
    .handler(
      async ({ context, input }) =>
        await testMailWebhook({ ...input, userId: context.userId })
    ),
};
