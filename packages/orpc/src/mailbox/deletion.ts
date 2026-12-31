import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import {
  mailbox,
  mailDomain,
  managedMailMessage,
  user,
} from "@quieter/database/schema";
import { and, eq } from "drizzle-orm";

import { listMailUpdateRecipients, publishMailUpdate } from "../mail-updates";
import { releaseManagedMailObjects } from "../managed-mail/messages/permanent-deletion";
import {
  getAuthorizedManagedMailbox,
  MAILBOX_PROVIDER_MANAGED,
} from "./access";

export const deleteManagedMailbox = async (input: {
  mailboxId: string;
  userId: string;
}) => {
  const { recipientUserIds: recipients, ...result } = await db.transaction(
    async (tx) => {
      const [target] = await tx
        .select({ organizationId: mailbox.organizationId })
        .from(mailbox)
        .where(
          and(
            eq(mailbox.id, input.mailboxId),
            eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
          )
        )
        .limit(1);
      if (target === undefined || target.organizationId === null) {
        throw new ORPCError("NOT_FOUND", {
          message: "Managed mailbox not found.",
        });
      }
      const now = new Date();
      // Everything that adds resources locks the payer before the team's
      // mailboxes. One of these people can be the payer, so they come first.
      await tx
        .update(user)
        .set({ defaultMailboxId: null, updatedAt: now })
        .where(eq(user.defaultMailboxId, input.mailboxId));
      await lockOrganizationMailboxAccess(tx, target.organizationId);
      const [locked] = await tx
        .select({ id: mailbox.id })
        .from(mailbox)
        .where(
          and(
            eq(mailbox.id, input.mailboxId),
            eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED),
            eq(mailbox.organizationId, target.organizationId)
          )
        )
        .for("update");
      if (locked === undefined) {
        throw new ORPCError("NOT_FOUND", {
          message: "Managed mailbox not found.",
        });
      }
      const selectedMailbox = await getAuthorizedManagedMailbox(
        { ...input, requiredRoles: ["manager"] },
        tx
      );
      const recipientUserIds = await listMailUpdateRecipients(
        input.mailboxId,
        tx
      );
      await releaseManagedMailObjects(
        tx,
        eq(managedMailMessage.mailboxId, input.mailboxId),
        now
      );
      await tx
        .delete(mailbox)
        .where(
          and(
            eq(mailbox.id, input.mailboxId),
            eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED)
          )
        );
      await tx
        .update(mailDomain)
        .set({ inboundRouteChangedAt: now, updatedAt: now })
        .where(
          and(
            eq(mailDomain.organizationId, selectedMailbox.organizationId),
            eq(
              mailDomain.domain,
              selectedMailbox.emailAddress.split("@")[1] ?? ""
            )
          )
        );
      return {
        deleted: true,
        mailboxId: input.mailboxId,
        organizationId: selectedMailbox.organizationId,
        recipientUserIds,
      };
    }
  );
  await publishMailUpdate(
    { mailboxId: input.mailboxId, type: "mailbox.changed" },
    { recipientUserIds: recipients }
  );
  return result;
};
