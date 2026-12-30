import { ORPCError } from "@orpc/server";
import { getOrganizationBillingOwnerId } from "@quieter/billing/entitlements";
import {
  assertPlanCapacity,
  lockPlanCapacity,
} from "@quieter/billing/plan-capacity";
import { db } from "@quieter/database/client";
import type {
  DatabaseExecutor,
  DatabaseTransaction,
} from "@quieter/database/client";
import { readMailDomainStatus } from "@quieter/database/mail-domain-state";
import { mailbox, mailDomain } from "@quieter/database/schema";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { assertRateLimit } from "../abuse-protection";
import { assertDomainBillingAccess } from "../mail-domain/billing";
import { setMailDomainCatchAll } from "../mail-domain/catch-all";
import { cleanupRemovedMailDomain } from "../mail-domain/cleanup";
import {
  getDomainConnectAvailability,
  startDomainConnect,
} from "../mail-domain/domain-connect-service";
import {
  assertMailDomainOwnerAvailable,
  withMailDomainLock,
} from "../mail-domain/ownership";
import {
  createMailDomainDnsRecords,
  createMailDomainInboundRecord,
  createMailDomainOwnershipToken,
  getMailDomainOwnershipToken,
  normalizeMailDomain,
  normalizeMailDomainDnsRecords,
} from "../mail-domain/records";
import {
  assertUserCanManageMailDomains,
  assertUserOrganizationMember,
  createOrLoadEmailIdentity,
  deleteMailDomainReceiptRule,
  ensureMailFromDomain,
  getAwsRegion,
  getDkimTokens,
  getEmailIdentity,
} from "../mail-domain/service";
import { verifyMailDomainSetup } from "../mail-domain/verification";
import { protectedProcedure, setupProcedure } from "./base";

const DAILY_DOMAIN_SETUP_LIMIT = 30;
const mailDomainModeSchema = z.enum(["send_only", "send_and_receive"]);

const countManagedMailboxesForDomain = async (input: {
  database?: DatabaseExecutor;
  domain: string;
  organizationId: string;
}) => {
  const [result] = await (input.database ?? db)
    .select({ count: count() })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.organizationId, input.organizationId),
        eq(mailbox.provider, "managed"),
        eq(
          sql<string>`lower(split_part(${mailbox.emailAddress}, '@', 2))`,
          input.domain
        )
      )
    );
  return result?.count ?? 0;
};

const buildMailDomainCatchAll = (row: {
  catchAllMailboxAddress: string | null;
  catchAllMailboxId: string | null;
  domain: string;
}) => {
  if (row.catchAllMailboxId === null || row.catchAllMailboxAddress === null) {
    return null;
  }
  return {
    emailAddress: row.catchAllMailboxAddress,
    mailboxId: row.catchAllMailboxId,
    pattern: `*@${row.domain}`,
  };
};

const reserveMailDomainSetup = async (input: {
  database: DatabaseTransaction;
  contextUserId: string;
  domain: string;
  mailFromDomain: string;
  mode: (typeof mailDomain.$inferSelect)["mode"];
  organizationId: string;
}) => {
  const now = new Date();
  const [reservation] = await input.database
    .insert(mailDomain)
    .values({
      createdAt: now,
      domain: input.domain,
      id: crypto.randomUUID(),
      mailFromDomain: input.mailFromDomain,
      mode: input.mode,
      modeUpdatedAt: now,
      modeUpdatedByUserId: input.contextUserId,
      organizationId: input.organizationId,
      requiredDnsRecords: [],
      status: "pending_dns",
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (reservation === undefined) {
    throw new ORPCError("CONFLICT", {
      message: "Domain setup changed. Refresh and try again.",
    });
  }
  return reservation;
};

/** Frees the slot of a setup that never received its DNS records. */
const releaseMailDomainReservation = async (domainId: string) => {
  await db
    .delete(mailDomain)
    .where(
      and(
        eq(mailDomain.id, domainId),
        eq(mailDomain.status, "pending_dns"),
        sql`jsonb_array_length(${mailDomain.requiredDnsRecords}) = 0`
      )
    );
};

/** These calls reach the mail provider, which limits all teams together. */
const assertDomainChangeRate = async (organizationId: string) => {
  await assertRateLimit({
    key: `mail-domain-check:${organizationId}`,
    limit: 20,
    message:
      "This team changed or checked its domains many times. Try in a minute.",
    windowMs: 60_000,
  });
};

export const mailDomainsRouter = {
  checkSetup: protectedProcedure
    .input(
      z.object({
        configureReceiving: z.boolean().optional(),
        domainId: z.string().trim().min(1),
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageMailDomains({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      await assertDomainBillingAccess(input.organizationId);
      await assertDomainChangeRate(input.organizationId);
      return await verifyMailDomainSetup(input);
    }),

  createSetup: setupProcedure
    .input(
      z.object({
        domain: z.string().trim().min(1),
        mode: mailDomainModeSchema,
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageMailDomains({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      await assertDomainBillingAccess(input.organizationId);

      const domain = normalizeMailDomain(input.domain);
      const mailFromDomain = `bounce.${domain}`;
      const payerUserId = await getOrganizationBillingOwnerId(
        input.organizationId,
        db
      );
      await assertRateLimit({
        key: `mail-domain-setup:${payerUserId ?? input.organizationId}`,
        limit: DAILY_DOMAIN_SETUP_LIMIT,
        message:
          "Too many domains were set up on this bill today. Try tomorrow.",
        windowMs: 86_400_000,
      });
      // Claim the slot first, so the billing lock never waits for the provider.
      const reserved = await withMailDomainLock(domain, async (database) => {
        await assertMailDomainOwnerAvailable({
          database,
          domain,
          organizationId: input.organizationId,
        });
        const capacity = await lockPlanCapacity(database, input.organizationId);
        const [claimed] = await database
          .select({ id: mailDomain.id })
          .from(mailDomain)
          .where(
            and(
              eq(mailDomain.domain, domain),
              eq(mailDomain.organizationId, input.organizationId)
            )
          )
          .limit(1);
        if (claimed !== undefined) {
          return null;
        }
        await assertPlanCapacity(database, capacity, "customDomains");
        return await reserveMailDomainSetup({
          contextUserId: context.userId,
          database,
          domain,
          mailFromDomain,
          mode: input.mode,
          organizationId: input.organizationId,
        });
      });
      return await withMailDomainLock(domain, async (database) => {
        await assertMailDomainOwnerAvailable({
          database,
          domain,
          organizationId: input.organizationId,
        });
        const [claim] = await database
          .select()
          .from(mailDomain)
          .where(
            and(
              eq(mailDomain.domain, domain),
              eq(mailDomain.organizationId, input.organizationId)
            )
          )
          .limit(1);

        if (claim === undefined) {
          throw new ORPCError("CONFLICT", {
            message: "Domain setup changed. Refresh and try again.",
          });
        }
        const { mode } = claim;
        const region = getAwsRegion();
        const createdIdentity = await createOrLoadEmailIdentity(domain);
        await ensureMailFromDomain({ domain, mailFromDomain });

        const identity =
          (createdIdentity.DkimAttributes?.Tokens?.length ?? 0) === 0
            ? await getEmailIdentity(domain)
            : createdIdentity;
        const records = createMailDomainDnsRecords({
          dkimHostedZone: identity.DkimAttributes?.SigningHostedZone,
          dkimTokens: getDkimTokens(identity),
          domain,
          mode,
          ownershipToken:
            getMailDomainOwnershipToken(claim.requiredDnsRecords) ??
            createMailDomainOwnershipToken(),
          region,
        });
        await database
          .update(mailDomain)
          .set({
            mailFromDomain,
            requiredDnsRecords: records,
            updatedAt: new Date(),
          })
          .where(eq(mailDomain.id, claim.id));
        return {
          domain,
          domainId: claim.id,
          mode,
          records,
          status: claim.status,
        };
      }).catch(async (error: unknown) => {
        if (reserved !== null) {
          await releaseMailDomainReservation(reserved.id);
        }
        throw error;
      });
    }),

  get: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        domainId: z.string().trim().min(1),
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserOrganizationMember({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      const [domain] = await db
        .select({
          catchAllMailboxAddress: mailbox.emailAddress,
          catchAllMailboxId: mailDomain.catchAllMailboxId,
          createdAt: mailDomain.createdAt,
          domain: mailDomain.domain,
          id: mailDomain.id,
          inboundStatus: mailDomain.inboundStatus,
          lastCheckResult: mailDomain.lastCheckResult,
          mailFromDomain: mailDomain.mailFromDomain,
          mode: mailDomain.mode,
          modeUpdatedAt: mailDomain.modeUpdatedAt,
          outboundStatus: mailDomain.outboundStatus,
          ownershipVerifiedAt: mailDomain.ownershipVerifiedAt,
          requiredDnsRecords: mailDomain.requiredDnsRecords,
          status: mailDomain.status,
          updatedAt: mailDomain.updatedAt,
          verifiedAt: mailDomain.verifiedAt,
        })
        .from(mailDomain)
        .leftJoin(mailbox, eq(mailbox.id, mailDomain.catchAllMailboxId))
        .where(
          and(
            eq(mailDomain.id, input.domainId),
            eq(mailDomain.organizationId, input.organizationId)
          )
        )
        .limit(1);
      if (domain === undefined) {
        throw new ORPCError("NOT_FOUND", {
          message: "Mail domain was not found in the active team.",
        });
      }

      const managedMailboxCount = await countManagedMailboxesForDomain({
        domain: domain.domain,
        organizationId: input.organizationId,
      });
      const { catchAllMailboxAddress, catchAllMailboxId, ...domainDetail } =
        domain;
      return {
        catchAll: buildMailDomainCatchAll({
          catchAllMailboxAddress,
          catchAllMailboxId,
          domain: domainDetail.domain,
        }),
        domain: {
          ...domainDetail,
          ...readMailDomainStatus(domainDetail),
          requiredDnsRecords: normalizeMailDomainDnsRecords(
            domain.requiredDnsRecords
          ),
        },
        managedMailboxCount,
        modeChangeBlockedReason:
          domain.mode === "send_and_receive" && managedMailboxCount > 0
            ? `${managedMailboxCount} shared ${managedMailboxCount === 1 ? "inbox uses" : "inboxes use"} incoming mail on this domain. Remove or migrate them before switching to send only.`
            : null,
      };
    }),

  getDomainConnectAvailability: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        domainId: z.string().trim().min(1),
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(
      async ({ context, input }) =>
        await getDomainConnectAvailability({ ...input, userId: context.userId })
    ),

  list: setupProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserOrganizationMember({
        organizationId: input.organizationId,
        userId: context.userId,
      });

      const domains = await db
        .select({
          catchAllMailboxAddress: mailbox.emailAddress,
          catchAllMailboxId: mailDomain.catchAllMailboxId,
          createdAt: mailDomain.createdAt,
          domain: mailDomain.domain,
          id: mailDomain.id,
          inboundStatus: mailDomain.inboundStatus,
          lastCheckResult: mailDomain.lastCheckResult,
          mailFromDomain: mailDomain.mailFromDomain,
          mode: mailDomain.mode,
          outboundStatus: mailDomain.outboundStatus,
          ownershipVerifiedAt: mailDomain.ownershipVerifiedAt,
          requiredDnsRecords: mailDomain.requiredDnsRecords,
          status: mailDomain.status,
          updatedAt: mailDomain.updatedAt,
          verifiedAt: mailDomain.verifiedAt,
        })
        .from(mailDomain)
        .leftJoin(mailbox, eq(mailbox.id, mailDomain.catchAllMailboxId))
        .where(eq(mailDomain.organizationId, input.organizationId))
        .orderBy(desc(mailDomain.createdAt));

      return {
        domains: domains.map(
          ({ catchAllMailboxAddress, catchAllMailboxId, ...domain }) => ({
            catchAll: buildMailDomainCatchAll({
              catchAllMailboxAddress,
              catchAllMailboxId,
              domain: domain.domain,
            }),
            ...domain,
            ...readMailDomainStatus(domain),
            requiredDnsRecords: normalizeMailDomainDnsRecords(
              domain.requiredDnsRecords
            ),
          })
        ),
      };
    }),

  remove: protectedProcedure
    .input(
      z.object({
        domainId: z.string().trim().min(1),
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageMailDomains({
        organizationId: input.organizationId,
        userId: context.userId,
      });

      await assertDomainChangeRate(input.organizationId);
      const [storedDomain] = await db
        .select({
          domain: mailDomain.domain,
          id: mailDomain.id,
        })
        .from(mailDomain)
        .where(
          and(
            eq(mailDomain.id, input.domainId),
            eq(mailDomain.organizationId, input.organizationId)
          )
        )
        .limit(1);
      if (storedDomain === undefined) {
        throw new ORPCError("NOT_FOUND", {
          message: "Mail domain was not found in the active team.",
        });
      }

      return await withMailDomainLock(storedDomain.domain, async (database) => {
        const [lockedDomain] = await database
          .select()
          .from(mailDomain)
          .where(
            and(
              eq(mailDomain.id, storedDomain.id),
              eq(mailDomain.organizationId, input.organizationId)
            )
          )
          .limit(1)
          .for("update");
        if (lockedDomain === undefined) {
          throw new ORPCError("NOT_FOUND", {
            message: "Mail domain was not found in the active team.",
          });
        }
        const managedMailboxCount = await countManagedMailboxesForDomain({
          database,
          domain: storedDomain.domain,
          organizationId: input.organizationId,
        });
        if (managedMailboxCount > 0) {
          throw new ORPCError("CONFLICT", {
            message: `Remove or migrate the ${managedMailboxCount} shared ${managedMailboxCount === 1 ? "inbox" : "inboxes"} on this domain first.`,
          });
        }

        const awsCleanupCompleted = await cleanupRemovedMailDomain({
          database,
          domain: storedDomain.domain,
          removedOwner: readMailDomainStatus(lockedDomain).ownershipVerified,
          removingClaimId: lockedDomain.id,
        });
        if (!awsCleanupCompleted) {
          throw new ORPCError("INTERNAL_SERVER_ERROR", {
            message: "The domain could not be removed completely. Try again.",
          });
        }
        await database
          .delete(mailDomain)
          .where(eq(mailDomain.id, storedDomain.id));

        return {
          awsCleanupCompleted,
          domain: storedDomain.domain,
          domainId: storedDomain.id,
          removed: true,
        };
      });
    }),

  setCatchAll: protectedProcedure
    .input(
      z.object({
        domainId: z.string().trim().min(1),
        expectedMailboxId: z.string().trim().min(1).nullable().optional(),
        mailboxId: z.string().trim().min(1).nullable(),
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageMailDomains({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return await setMailDomainCatchAll({ ...input, userId: context.userId });
    }),

  startDomainConnect: protectedProcedure
    .input(
      z.object({
        domainId: z.string().trim().min(1),
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageMailDomains({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      await assertDomainBillingAccess(input.organizationId);
      await assertDomainChangeRate(input.organizationId);
      return await startDomainConnect({ ...input, userId: context.userId });
    }),

  updateMode: protectedProcedure
    .input(
      z.object({
        domainId: z.string().trim().min(1),
        mode: mailDomainModeSchema,
        organizationId: z.string().trim().min(1),
      })
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageMailDomains({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      await assertDomainBillingAccess(input.organizationId);

      await assertDomainChangeRate(input.organizationId);
      const [storedDomain] = await db
        .select({
          domain: mailDomain.domain,
          id: mailDomain.id,
          mode: mailDomain.mode,
          requiredDnsRecords: mailDomain.requiredDnsRecords,
        })
        .from(mailDomain)
        .where(
          and(
            eq(mailDomain.id, input.domainId),
            eq(mailDomain.organizationId, input.organizationId)
          )
        )
        .limit(1);
      if (storedDomain === undefined) {
        throw new ORPCError("NOT_FOUND", {
          message: "Mail domain was not found in the active team.",
        });
      }
      return await withMailDomainLock(storedDomain.domain, async (database) => {
        await assertMailDomainOwnerAvailable({
          database,
          domain: storedDomain.domain,
          organizationId: input.organizationId,
        });
        const [currentDomain] = await database
          .select()
          .from(mailDomain)
          .where(
            and(
              eq(mailDomain.id, storedDomain.id),
              eq(mailDomain.organizationId, input.organizationId)
            )
          )
          .limit(1)
          .for("update");
        if (currentDomain === undefined) {
          throw new ORPCError("NOT_FOUND", {
            message: "Mail domain was not found in the active team.",
          });
        }
        const status = readMailDomainStatus(currentDomain);
        if (currentDomain.mode === input.mode) {
          return { mode: currentDomain.mode, ...status };
        }
        const records = currentDomain.requiredDnsRecords.filter(
          (record) => record.purpose !== "inbound_mx"
        );
        const inboundStatus =
          input.mode === "send_and_receive" ? "pending_dns" : null;
        if (inboundStatus !== null) {
          records.push(
            createMailDomainInboundRecord(currentDomain.domain, getAwsRegion())
          );
        }
        const now = new Date();
        if (input.mode === "send_only") {
          const managedMailboxCount = await countManagedMailboxesForDomain({
            database,
            domain: currentDomain.domain,
            organizationId: input.organizationId,
          });
          if (managedMailboxCount > 0) {
            throw new ORPCError("CONFLICT", {
              message: `${managedMailboxCount} shared ${managedMailboxCount === 1 ? "inbox uses" : "inboxes use"} incoming mail on this domain. Remove or migrate them before switching to send only.`,
            });
          }
          if (!(await deleteMailDomainReceiptRule(currentDomain.domain))) {
            throw new ORPCError("INTERNAL_SERVER_ERROR", {
              message: "Incoming mail could not be disabled. Try again.",
            });
          }
        }
        await database
          .update(mailDomain)
          .set({
            inboundStatus,
            lastCheckResult:
              currentDomain.lastCheckResult === null
                ? null
                : {
                    ...currentDomain.lastCheckResult,
                    checks: currentDomain.lastCheckResult.checks.filter(
                      (check) =>
                        check.purpose !== "inbound_mx" &&
                        check.purpose !== "receipt_rule"
                    ),
                  },
            mode: input.mode,
            modeUpdatedAt: now,
            modeUpdatedByUserId: context.userId,
            outboundStatus: status.outboundStatus,
            ownershipVerifiedAt:
              currentDomain.ownershipVerifiedAt ??
              (status.ownershipVerified
                ? (currentDomain.verifiedAt ?? now)
                : null),
            requiredDnsRecords: records,
            status: inboundStatus ?? status.outboundStatus,
            updatedAt: now,
          })
          .where(eq(mailDomain.id, currentDomain.id));
        return { ...status, inboundStatus, mode: input.mode };
      });
    }),
};
