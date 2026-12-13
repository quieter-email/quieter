import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { readMailDomainStatus } from "@quieter/database/mail-domain-state";
import { managedMailboxSoleOwner } from "@quieter/database/mailbox-ownership";
import { mailbox, mailDomain } from "@quieter/database/schema";
import { and, eq, not } from "drizzle-orm";

import { MAILBOX_PROVIDER_MANAGED } from "../mailbox/access";
import { agentMailbox } from "../mailbox/agent-restrictions";
import { assertDomainBillingAccess } from "./billing";
import { assertCustomerMailDomain } from "./ownership";

export type MailDomainCatchAll = {
  emailAddress: string;
  mailboxId: string;
  pattern: string;
};

export const setMailDomainCatchAll = async (input: {
  domainId: string;
  expectedMailboxId?: string | null;
  mailboxId: string | null;
  organizationId: string;
  userId?: string;
}): Promise<{ catchAll: MailDomainCatchAll | null }> => {
  if (input.mailboxId !== null) {
    await assertDomainBillingAccess(input.organizationId);
  }
  return await db.transaction(async (tx) => {
    const [targetMailbox] =
      input.mailboxId === null
        ? []
        : await tx
            .select({
              emailAddress: mailbox.emailAddress,
              id: mailbox.id,
            })
            .from(mailbox)
            .where(
              and(
                eq(mailbox.id, input.mailboxId),
                eq(mailbox.organizationId, input.organizationId),
                eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED),
                not(agentMailbox)
              )
            )
            .for("update");
    if (input.mailboxId !== null && targetMailbox === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose an eligible mailbox in this team.",
      });
    }
    if (targetMailbox !== undefined) {
      const [access] = await tx
        .select({ soleOwnerId: managedMailboxSoleOwner })
        .from(mailbox)
        .where(eq(mailbox.id, targetMailbox.id));
      if (
        access === undefined ||
        (access.soleOwnerId !== null && access.soleOwnerId !== input.userId)
      ) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Choose an eligible mailbox in this team.",
        });
      }
    }

    const [storedDomain] = await tx
      .select()
      .from(mailDomain)
      .where(
        and(
          eq(mailDomain.id, input.domainId),
          eq(mailDomain.organizationId, input.organizationId)
        )
      )
      .for("update");
    if (storedDomain === undefined) {
      throw new ORPCError("NOT_FOUND", {
        message: "Mail domain was not found in the active team.",
      });
    }

    const previousMailboxId = storedDomain.catchAllMailboxId;
    if (
      previousMailboxId !== input.mailboxId &&
      (input.expectedMailboxId === undefined
        ? input.mailboxId !== null && previousMailboxId !== null
        : previousMailboxId !== input.expectedMailboxId)
    ) {
      throw new ORPCError("CONFLICT", {
        message: "The whole-domain inbox changed. Refresh and try again.",
      });
    }

    let catchAll: MailDomainCatchAll | null = null;
    if (targetMailbox !== undefined) {
      const status = readMailDomainStatus(storedDomain);
      if (!status.ownershipVerified || status.inboundStatus !== "verified") {
        throw new ORPCError("BAD_REQUEST", {
          message:
            "Verify incoming mail on this domain before changing its whole-domain inbox.",
        });
      }
      assertCustomerMailDomain(storedDomain.domain);
      if (targetMailbox.emailAddress.split("@")[1] !== storedDomain.domain) {
        throw new ORPCError("BAD_REQUEST", {
          message: "The mailbox address must use this domain.",
        });
      }
      catchAll = {
        emailAddress: targetMailbox.emailAddress,
        mailboxId: targetMailbox.id,
        pattern: `*@${storedDomain.domain}`,
      };
    }

    const now = new Date();
    await tx
      .update(mailDomain)
      .set({
        catchAllMailboxId: input.mailboxId,
        inboundRouteChangedAt: now,
        updatedAt: now,
      })
      .where(eq(mailDomain.id, storedDomain.id));
    return { catchAll };
  });
};
