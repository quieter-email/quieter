import { ORPCError } from "@orpc/server";
import {
  filterMcpMailboxes,
  fullMcpAccess,
  mcpAccessSchema,
} from "@quieter/auth/mcp";
import { db } from "@quieter/database/client";
import { oauthClient, oauthConsent } from "@quieter/database/schema";
import type { BulkMailAction } from "@quieter/mail/bulk-jobs";
import type { MailboxCapabilities } from "@quieter/mail/data-plane";
import { and, eq, isNull, or, sql } from "drizzle-orm";

import { getAuthorizedManagedMailbox } from "../mailbox/access";
import { assertAccessibleMailbox } from "../mailbox/service";

export const bulkMailActionCapability = {
  "add-labels": "canManageLabels",
  "delete-permanently": "canDeletePermanently",
  done: "canSetPlacement",
  "mark-important": "canSetImportance",
  "mark-read": "canMarkRead",
  "mark-unread": "canMarkRead",
  "move-spam": "canMoveToSpam",
  "move-trash": "canMoveToTrash",
  "remove-labels": "canManageLabels",
  restore: "canMoveToInbox",
  "return-to-inbox": "canSetPlacement",
} satisfies Record<BulkMailAction["kind"], keyof MailboxCapabilities>;

export const isBulkMailQuarantine = (action: BulkMailAction) =>
  action.kind === "delete-permanently" ||
  action.kind === "move-spam" ||
  action.kind === "move-trash";

export const authorizeBulkMailMcpGrant = async (input: {
  action?: BulkMailAction;
  mailboxId: string;
  mcpClientId: string;
  mcpConsentId: string;
  userId: string;
}) => {
  const [consent] = await db
    .select({ access: oauthConsent.mcpAccess, id: oauthConsent.id })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(
      and(
        eq(oauthConsent.clientId, input.mcpClientId),
        eq(oauthConsent.userId, input.userId),
        eq(oauthConsent.id, input.mcpConsentId),
        or(isNull(oauthClient.disabled), eq(oauthClient.disabled, false)),
        sql`${oauthConsent.scopes} ?| ARRAY['quieter:mail', 'quieter:account']::text[]`
      )
    )
    .limit(1);
  if (consent === undefined) {
    throw new ORPCError("FORBIDDEN", {
      message: "The connected app no longer has access to this job.",
    });
  }
  const access =
    mcpAccessSchema.nullable().parse(consent.access) ?? fullMcpAccess;
  const allowed = filterMcpMailboxes(access, [{ id: input.mailboxId }]);
  if (
    allowed.length === 0 ||
    (!access.permissions.delete &&
      input.action !== undefined &&
      isBulkMailQuarantine(input.action))
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "The connected app no longer has access to this job.",
    });
  }
  return consent.id;
};

export const authorizeBulkMail = async (input: {
  action: BulkMailAction;
  mailboxId: string;
  userId: string;
}) => {
  const selected = await assertAccessibleMailbox(input);
  if (!selected.capabilities[bulkMailActionCapability[input.action.kind]]) {
    throw new ORPCError("FORBIDDEN", {
      message: "You cannot run this action in this mailbox.",
    });
  }
  if (selected.provider === "managed" && isBulkMailQuarantine(input.action)) {
    await getAuthorizedManagedMailbox({ ...input, requiredRoles: ["manager"] });
  }
  return {
    emailAddress: selected.emailAddress,
    mailboxId: selected.id,
    provider: selected.provider,
    userId: input.userId,
  };
};
