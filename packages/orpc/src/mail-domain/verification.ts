import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { readMailDomainStatus } from "@quieter/database/mail-domain-state";
import type { MailDomainCheckResult } from "@quieter/database/schema";
import { mailDomain } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { and, eq } from "drizzle-orm";

import { isInboundMailPaused } from "./inbound-pause-state";
import {
  assertMailDomainOwnerAvailable,
  withMailDomainLock,
} from "./ownership";
import type { MailDomainCheck } from "./records";
import {
  createMailDomainOwnershipRecord,
  evaluateMailDomainDns,
  getMailDomainOwnershipToken,
  normalizeMailDomainDnsRecords,
} from "./records";
import {
  checkMailDomainDnsRecords,
  createSesIdentityCheck,
  createSesMailFromCheck,
  defaultDnsLookup,
  ensureReceiptRule,
  getEmailIdentity,
} from "./service";

const checkSendingProvider = async (
  domain: string
): Promise<MailDomainCheck[]> => {
  try {
    const identity = await getEmailIdentity(domain);
    return [createSesIdentityCheck(identity), createSesMailFromCheck(identity)];
  } catch (error) {
    reportError(error, { boundary: "mail-domain-sending" });
    return [
      {
        message: "Sending could not be checked. Try again.",
        ok: false,
        purpose: "ses_identity",
        unavailable: true,
      },
    ];
  }
};

const checkReceiptRule = async (domain: string): Promise<MailDomainCheck> => {
  try {
    await ensureReceiptRule(domain);
    return {
      message: "Incoming mail routing is configured.",
      ok: true,
      purpose: "receipt_rule",
    };
  } catch (error) {
    reportError(error, { boundary: "mail-domain-receipt-rule" });
    return {
      message: "Incoming mail routing could not be confirmed. Try again.",
      ok: false,
      purpose: "receipt_rule",
    };
  }
};

export const verifyMailDomainSetup = async (input: {
  domainId: string;
  organizationId: string;
}) => {
  const scope = and(
    eq(mailDomain.id, input.domainId),
    eq(mailDomain.organizationId, input.organizationId)
  );
  const [claim] = await db
    .select({ domain: mailDomain.domain })
    .from(mailDomain)
    .where(scope)
    .limit(1);
  if (claim === undefined) {
    throw new ORPCError("NOT_FOUND", {
      message: "Mail domain setup was not found in the active team.",
    });
  }
  return await withMailDomainLock(claim.domain, async (database) => {
    await assertMailDomainOwnerAvailable({
      database,
      domain: claim.domain,
      organizationId: input.organizationId,
    });
    const [storedDomain] = await database
      .select()
      .from(mailDomain)
      .where(scope)
      .limit(1)
      .for("update");
    if (storedDomain === undefined) {
      throw new ORPCError("NOT_FOUND", {
        message: "Mail domain setup was not found in the active team.",
      });
    }

    const requiredDnsRecords = normalizeMailDomainDnsRecords(
      getMailDomainOwnershipToken(storedDomain.requiredDnsRecords)
        ? storedDomain.requiredDnsRecords
        : [
            ...storedDomain.requiredDnsRecords.filter(
              (record) => record.purpose !== "ownership"
            ),
            createMailDomainOwnershipRecord(storedDomain.domain),
          ]
    );
    const [checks, sendingChecks] = await Promise.all([
      checkMailDomainDnsRecords(defaultDnsLookup, requiredDnsRecords),
      checkSendingProvider(storedDomain.domain),
    ]);
    const previous = readMailDomainStatus(storedDomain);
    const { ownershipVerified, outboundStatus, inboundReady } =
      evaluateMailDomainDns(checks, previous);

    let inboundStatus: typeof previous.inboundStatus = null;
    if (storedDomain.mode === "send_and_receive") {
      inboundStatus = "failed";
      if (
        inboundReady &&
        (await isInboundMailPaused(input.organizationId, database))
      ) {
        ({ inboundStatus } = previous);
        checks.push({
          message:
            "Incoming mail is paused for this team. Check the plan in Settings, Billing.",
          ok: false,
          purpose: "receipt_rule",
        });
      } else if (inboundReady) {
        const receiptCheck = await checkReceiptRule(storedDomain.domain);
        checks.push(receiptCheck);
        if (receiptCheck.ok) {
          inboundStatus = "verified";
        }
      }
    }

    const status =
      outboundStatus === "verified" &&
      (inboundStatus === null || inboundStatus === "verified")
        ? "verified"
        : "failed";
    // Keep established routes visible to older receipt workers during the release overlap.
    const legacyStatus =
      inboundStatus === "verified" ||
      (storedDomain.mode === "send_and_receive" &&
        storedDomain.status === "verified") ||
      (storedDomain.mode === "send_only" && outboundStatus === "verified")
        ? "verified"
        : "failed";
    const now = new Date();
    const verifiedAt =
      legacyStatus === "verified" ? (storedDomain.verifiedAt ?? now) : null;
    const lastCheckResult = {
      checkedAt: now.toISOString(),
      checks: [...sendingChecks, ...checks],
    } satisfies MailDomainCheckResult;
    await database
      .update(mailDomain)
      .set({
        inboundStatus,
        lastCheckResult,
        outboundStatus,
        ownershipVerifiedAt:
          storedDomain.ownershipVerifiedAt ??
          (ownershipVerified ? (storedDomain.verifiedAt ?? now) : null),
        requiredDnsRecords,
        status: legacyStatus,
        updatedAt: now,
        verifiedAt,
      })
      .where(scope);

    return {
      checks: lastCheckResult.checks,
      domain: storedDomain.domain,
      domainId: storedDomain.id,
      inboundStatus,
      mode: storedDomain.mode,
      outboundStatus,
      ownershipVerified,
      status,
      verifiedAt,
    };
  });
};
