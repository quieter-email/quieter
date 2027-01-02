import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailboxSenderRule } from "@quieter/database/schema";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import { senderRuleScope } from "../../mail/sender-rules";
import { getRuleMailbox } from "../../mailbox/access";
import { mailboxIdSchema, protectedProcedure } from "../base";

const mailboxInput = z.strictObject({ mailboxId: mailboxIdSchema });
const ruleInput = mailboxInput.extend({
  action: z.enum(["spam", "trash"]),
  sender: z.string().trim().toLowerCase().pipe(z.email()),
});

const ruleFields = {
  action: mailboxSenderRule.action,
  id: mailboxSenderRule.id,
  sender: mailboxSenderRule.sender,
};

const getSenderRuleMailbox = async (mailboxId: string, userId: string) => {
  const account = await getRuleMailbox({
    mailboxId,
    requiredRoles: ["manager"],
    userId,
  });
  const ownerUserId = account.provider === "gmail" ? userId : null;
  return {
    emailAddress: account.emailAddress,
    ownerUserId,
    scope: senderRuleScope(mailboxId, ownerUserId),
  };
};

export const senderRuleProcedures = {
  createSenderRule: protectedProcedure
    .input(ruleInput)
    .handler(async ({ context: { userId }, input }) => {
      const account = await getSenderRuleMailbox(input.mailboxId, userId);
      if (account.emailAddress.toLowerCase() === input.sender) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Choose an address other than your own.",
        });
      }
      const [created] = await db
        .insert(mailboxSenderRule)
        .values({
          ...input,
          createdAt: new Date(),
          id: randomUUID(),
          ownerUserId: account.ownerUserId,
        })
        .onConflictDoNothing()
        .returning(ruleFields);
      if (created !== undefined) {
        return { created: true, rule: created };
      }
      const [existing] = await db
        .select(ruleFields)
        .from(mailboxSenderRule)
        .where(and(account.scope, eq(mailboxSenderRule.sender, input.sender)));
      if (existing?.action === input.action) {
        return { created: false, rule: existing };
      }
      throw new ORPCError("CONFLICT", {
        message:
          "Check the existing rule for this sender in Automations before adding another.",
      });
    }),
  deleteSenderRule: protectedProcedure
    .input(ruleInput.extend({ id: z.uuid() }))
    .handler(async ({ context: { userId }, input }) => {
      const account = await getSenderRuleMailbox(input.mailboxId, userId);
      const [removed] = await db
        .delete(mailboxSenderRule)
        .where(
          and(
            account.scope,
            eq(mailboxSenderRule.id, input.id),
            eq(mailboxSenderRule.sender, input.sender),
            eq(mailboxSenderRule.action, input.action)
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
  listSenderRules: protectedProcedure
    .route({ method: "GET" })
    .input(mailboxInput)
    .handler(async ({ context: { userId }, input }) => {
      const account = await getSenderRuleMailbox(input.mailboxId, userId);
      const rules = await db
        .select(ruleFields)
        .from(mailboxSenderRule)
        .where(account.scope)
        .orderBy(asc(mailboxSenderRule.sender));
      return { emailAddress: account.emailAddress, rules };
    }),
};
