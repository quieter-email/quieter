import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { readMailDomainStatus } from "@quieter/database/mail-domain-state";
import { mailbox, mailDomain } from "@quieter/database/schema";
import { and, eq, or, sql } from "drizzle-orm";

import { MAILBOX_PROVIDER_MANAGED } from "../mailbox/access";
import { allowMailboxCollaboration } from "../mailbox/managed-grants";
import { assertDomainBillingAccess } from "./billing";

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
              ownerUserId: mailbox.managedOwnerUserId,
            })
            .from(mailbox)
            .where(
              and(
                eq(mailbox.id, input.mailboxId),
                eq(mailbox.organizationId, input.organizationId),
                eq(mailbox.provider, MAILBOX_PROVIDER_MANAGED),
                or(
                  eq(mailbox.accessMode, "shared"),
                  input.userId === undefined
                    ? undefined
                    : eq(mailbox.managedOwnerUserId, input.userId)
                )
              )
            )
            .for("update");
    if (input.mailboxId !== null && targetMailbox === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose an eligible mailbox in this team.",
      });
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
      if (targetMailbox.emailAddress.split("@")[1] !== storedDomain.domain) {
        throw new ORPCError("BAD_REQUEST", {
          message: "The mailbox address must use this domain.",
        });
      }
      if (targetMailbox.ownerUserId !== null) {
        await tx.execute(
          sql`select set_config('quieter.action_protocol', 'personal-actions-v1', true)`
        );
        await allowMailboxCollaboration(
          tx,
          { mailboxId: targetMailbox.id, organizationId: input.organizationId },
          targetMailbox.ownerUserId
        );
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
