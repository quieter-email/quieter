import { and, eq, isNotNull, or, sql } from "drizzle-orm";

import type { MailDomainStatus } from "./schema";
import { mailDomain } from "./schema";

export const establishedMailDomainOwnership = or(
  isNotNull(mailDomain.ownershipVerifiedAt),
  eq(mailDomain.status, "verified")
);

export const activeMailDomainReceiptRoute = and(
  eq(mailDomain.mode, "send_and_receive"),
  establishedMailDomainOwnership
);

export const inboundMailDomainReady = and(
  activeMailDomainReceiptRoute,
  eq(
    sql<MailDomainStatus>`coalesce(${mailDomain.inboundStatus}, ${mailDomain.status})`,
    "verified"
  )
);

export const outboundMailDomainReady = and(
  establishedMailDomainOwnership,
  eq(
    sql<MailDomainStatus>`coalesce(${mailDomain.outboundStatus}, ${mailDomain.status})`,
    "verified"
  )
);

export const readMailDomainStatus = (
  row: Pick<
    typeof mailDomain.$inferSelect,
    | "inboundStatus"
    | "mode"
    | "outboundStatus"
    | "ownershipVerifiedAt"
    | "status"
  >
) => ({
  inboundStatus:
    row.mode === "send_only" ? null : (row.inboundStatus ?? row.status),
  outboundStatus: row.outboundStatus ?? row.status,
  ownershipVerified:
    row.ownershipVerifiedAt !== null || row.status === "verified",
});
