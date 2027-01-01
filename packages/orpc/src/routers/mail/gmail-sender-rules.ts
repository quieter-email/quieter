import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { gmailSenderRule } from "@quieter/database/schema";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import { assertOwnedGmailMailbox } from "../../mailbox/access";
import { mailboxIdSchema, protectedProcedure } from "../base";

const mailboxInput = z.strictObject({ mailboxId: mailboxIdSchema });
const ruleInput = mailboxInput.extend({
  action: z.enum(["spam", "trash"]),
  sender: z.string().trim().toLowerCase().pipe(z.email()),
});

const ruleFields = {
  action: gmailSenderRule.action,
  id: gmailSenderRule.id,
  sender: gmailSenderRule.sender,
};

const ownedRules = (mailboxId: string, userId: string) =>
  and(
    eq(gmailSenderRule.mailboxId, mailboxId),
    eq(gmailSenderRule.ownerUserId, userId)
  );

export const gmailSenderRuleProcedures = {
  createGmailSenderRule: protectedProcedure
    .input(ruleInput)
    .handler(async ({ context: { userId }, input }) => {
      const account = await assertOwnedGmailMailbox({
        mailboxId: input.mailboxId,
        userId,
      });
      if (account.emailAddress.toLowerCase() === input.sender) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Choose an address other than your own.",
        });
      }
      const [created] = await db
        .insert(gmailSenderRule)
        .values({
          ...input,
          createdAt: new Date(),
          id: randomUUID(),
          ownerUserId: userId,
        })
        .onConflictDoNothing()
        .returning(ruleFields);
      if (created !== undefined) {
        return { created: true, rule: created };
      }
      const [existing] = await db
        .select(ruleFields)
        .from(gmailSenderRule)
        .where(
          and(
            ownedRules(input.mailboxId, userId),
            eq(gmailSenderRule.sender, input.sender)
          )
        );
      if (existing?.action === input.action) {
        return { created: false, rule: existing };
      }
      throw new ORPCError("CONFLICT", {
        message:
          "Check the existing rule for this sender in Automations before adding another.",
      });
    }),
  deleteGmailSenderRule: protectedProcedure
    .input(ruleInput.extend({ id: z.uuid() }))
    .handler(async ({ context: { userId }, input }) => {
      await assertOwnedGmailMailbox({ mailboxId: input.mailboxId, userId });
      const [removed] = await db
        .delete(gmailSenderRule)
        .where(
          and(
            ownedRules(input.mailboxId, userId),
            eq(gmailSenderRule.id, input.id),
            eq(gmailSenderRule.sender, input.sender),
            eq(gmailSenderRule.action, input.action)
          )
        )
        .returning(ruleFields);
      if (removed === undefined) {
        throw new ORPCError("CONFLICT", {
          message: "This sender rule changed. Check Automations and try again.",
        });
      }
      return removed;
    }),
  listGmailSenderRules: protectedProcedure
    .route({ method: "GET" })
    .input(mailboxInput)
    .handler(async ({ context: { userId }, input }) => {
      const account = await assertOwnedGmailMailbox({
        mailboxId: input.mailboxId,
        userId,
      });
      const rules = await db
        .select(ruleFields)
        .from(gmailSenderRule)
        .where(ownedRules(input.mailboxId, userId))
        .orderBy(asc(gmailSenderRule.sender));
      return { emailAddress: account.emailAddress, rules };
    }),
};
