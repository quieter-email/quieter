import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { readMailDomainStatus } from "@quieter/database/mail-domain-state";
import type { MailDomainCheckResult } from "@quieter/database/schema";
import { mailDomain, mailReceiptRoute } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq } from "drizzle-orm";

import { syncMailDomainNow, syncSelfHostRoute } from "./cleanup";
import { requestMailDomainCleanup } from "./cleanup-queue";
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
  getEmailIdentity,
} from "./service";

const checkSendingProvider = async (
  domain: string
): Promise<{ identityOwned: boolean; checks: MailDomainCheck[] }> => {
  try {
    const identity = await getEmailIdentity(domain);
    return {
      checks: [
        createSesIdentityCheck(identity),
        createSesMailFromCheck(identity, domain),
      ],
      identityOwned: true,
    };
  } catch (error) {
    if (error instanceof ORPCError && error.code === "CONFLICT") {
      return {
        checks: [
          { message: error.message, ok: false, purpose: "ses_identity" },
        ],
        identityOwned: false,
      };
    }
    reportError(error, { boundary: "mail-domain-sending" });
    return {
      checks: [
        {
          message: "Sending could not be checked. Try again.",
          ok: false,
          purpose: "ses_identity",
          unavailable: true,
        },
      ],
      identityOwned: false,
    };
  }
};

const checkReceiptRule = async (
  domain: string,
  configureReceiving: boolean,
  database: DatabaseTransaction
): Promise<MailDomainCheck> => {
  try {
    await syncSelfHostRoute(domain, configureReceiving, database);
    return {
      message: "Incoming mail routing is configured.",
      ok: true,
      purpose: "receipt_rule",
    };
  } catch (error) {
    if (error instanceof ORPCError && error.code === "CONFLICT") {
      return { message: error.message, ok: false, purpose: "receipt_rule" };
    }
    reportError(error, { boundary: "mail-domain-receipt-rule" });
    return {
      message: "Incoming mail routing could not be confirmed. Try again.",
      ok: false,
      purpose: "receipt_rule",
    };
  }
};

const isRouted = async (domain: string, database: DatabaseTransaction) => {
  const [route] = await database
    .select({ rule: mailReceiptRoute.rule })
    .from(mailReceiptRoute)
    .where(eq(mailReceiptRoute.domain, domain))
    .limit(1);
  return route !== undefined;
};

const checkMailDomainSetup = async (input: {
  configureReceiving?: boolean;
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
    const [checks, { checks: sendingChecks, identityOwned }] =
      await Promise.all([
        checkMailDomainDnsRecords(defaultDnsLookup, requiredDnsRecords),
        checkSendingProvider(storedDomain.domain),
      ]);
    const previous = readMailDomainStatus(storedDomain);
    const dns = evaluateMailDomainDns(checks, previous);
    const { ownershipVerified, inboundReady } = dns;
    const outboundStatus =
      serverEnv.QUIETER_SELF_HOST_MANAGED === true &&
      sendingChecks.some(
        (check) =>
          !check.ok &&
          (check.unavailable !== true || previous.outboundStatus !== "verified")
      )
        ? "failed"
        : dns.outboundStatus;

    let needsRoute = false;
    let inboundStatus: typeof previous.inboundStatus = null;
    if (storedDomain.mode === "send_and_receive") {
      inboundStatus = "failed";
      const configureReceiving =
        serverEnv.QUIETER_SELF_HOST_MANAGED === true &&
        input.configureReceiving === true &&
        checks.some((check) => check.purpose === "ownership" && check.ok);
      if (
        (inboundReady || configureReceiving) &&
        (await isInboundMailPaused(input.organizationId, database))
      ) {
        ({ inboundStatus } = previous);
        checks.push({
          message:
            "Incoming mail is paused for this team. Check the plan in Settings, Billing.",
          ok: false,
          purpose: "receipt_rule",
        });
      } else if (serverEnv.QUIETER_SELF_HOSTED === true) {
        if (identityOwned && (inboundReady || configureReceiving)) {
          const receiptCheck = await checkReceiptRule(
            storedDomain.domain,
            configureReceiving,
            database
          );
          checks.push(receiptCheck);
          if (receiptCheck.ok && inboundReady) {
            inboundStatus = "verified";
          }
        }
      } else if (inboundReady) {
        needsRoute = !(await isRouted(storedDomain.domain, database));
        checks.push({
          message: needsRoute
            ? "Incoming mail routing could not be confirmed. Try again."
            : "Incoming mail routing is configured.",
          ok: !needsRoute,
          purpose: "receipt_rule",
        });
        if (needsRoute) {
          await requestMailDomainCleanup([storedDomain.domain], database);
        } else {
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
      needsRoute,
      result: {
        checks: lastCheckResult.checks,
        domain: storedDomain.domain,
        domainId: storedDomain.id,
        inboundStatus,
        mode: storedDomain.mode,
        outboundStatus,
        ownershipVerified,
        status,
        verifiedAt,
      },
    };
  });
};

export const verifyMailDomainSetup = async (
  input: Parameters<typeof checkMailDomainSetup>[0]
) => {
  const first = await checkMailDomainSetup(input);
  if (!first.needsRoute) {
    return first.result;
  }
  // The first check stored that the team owns the domain and queued its route.
  await syncMailDomainNow(first.result.domain);
  const second = await checkMailDomainSetup(input);
  return second.result;
};
