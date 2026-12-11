import { z } from "zod";

import {
  createManagedImapCredential,
  getManagedImapSettings,
  revokeManagedImapCredential,
  rotateManagedImapCredential,
  setManagedImapEnabled,
} from "../../managed-mail/imap/credentials";
import { browserSessionProcedure, mailboxIdSchema } from "../base";

const credentialIdSchema = z.string().trim().min(1);
const credentialLabelSchema = z.string().trim().min(1).max(64);

export const managedImapRouter = {
  createManagedImapCredential: browserSessionProcedure
    .input(
      z.object({
        label: credentialLabelSchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      return await createManagedImapCredential({
        ...input,
        userId: context.userId,
      });
    }),
  getManagedImapSettings: browserSessionProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      return await getManagedImapSettings({
        ...input,
        userId: context.userId,
      });
    }),
  revokeManagedImapCredential: browserSessionProcedure
    .input(
      z.object({
        credentialId: credentialIdSchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await revokeManagedImapCredential({
          ...input,
          userId: context.userId,
        })
    ),
  rotateManagedImapCredential: browserSessionProcedure
    .input(
      z.object({
        credentialId: credentialIdSchema,
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      context.resHeaders?.set("Cache-Control", "private, no-store");
      return await rotateManagedImapCredential({
        ...input,
        userId: context.userId,
      });
    }),
  setManagedImapEnabled: browserSessionProcedure
    .input(
      z.object({
        enabled: z.boolean(),
        mailboxId: mailboxIdSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await setManagedImapEnabled({
          ...input,
          userId: context.userId,
        })
    ),
};
