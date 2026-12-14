import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { outboundMailDomainReady } from "@quieter/database/mail-domain-state";
import { mailDomain, user } from "@quieter/database/schema";
import { sendMessageInputSchema } from "@quieter/mail/send";
import { and, eq } from "drizzle-orm";

import { consumeRateLimit } from "./abuse-protection";
import { assertTransactionalTeamAccess } from "./account-actions/transactional-access";
import { assertUserCanManageOrganizationSettings } from "./mail-domain/service";
import {
  OrganizationMailSendError,
  sendOrganizationMailMessage,
} from "./organization-mail";

export const sendOrganizationTestEmail = async (input: {
  domainId: string;
  idempotencyKey: string;
  organizationId: string;
  userId: string;
}) => {
  await assertTransactionalTeamAccess({
    organizationId: input.organizationId,
    requireApiKeys: true,
    userId: input.userId,
  });
  const [[account], [domain]] = await Promise.all([
    db
      .select({ email: user.email })
      .from(user)
      .where(and(eq(user.id, input.userId), eq(user.emailVerified, true)))
      .limit(1),
    db
      .select({ name: mailDomain.domain })
      .from(mailDomain)
      .where(
        and(
          eq(mailDomain.id, input.domainId),
          eq(mailDomain.organizationId, input.organizationId),
          outboundMailDomainReady
        )
      )
      .limit(1),
  ]);
  if (account === undefined) {
    throw new ORPCError("FORBIDDEN", {
      message: "Verify your account email before sending a test.",
    });
  }
  if (domain === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a verified sending domain for this team.",
    });
  }
  const budget = await consumeRateLimit({
    key: `test-email:${input.userId}`,
    limit: 5,
    windowMs: 60_000,
  });
  if (!budget.allowed) {
    throw new ORPCError("RATE_LIMITED", {
      data: {
        provider: "server",
        retryAfter: Math.max(
          1,
          Math.ceil((budget.resetAt.getTime() - Date.now()) / 1000)
        ),
      },
      message: "Too many test emails. Try again in a minute.",
      status: 429,
    });
  }

  try {
    return await sendOrganizationMailMessage({
      authorizeSender: async (_, transaction) => {
        await assertUserCanManageOrganizationSettings(
          input,
          transaction,
          "share"
        );
      },
      message: sendMessageInputSchema.parse({
        from: `test@${domain.name}`,
        idempotencyKey: `test-email:${input.idempotencyKey}`,
        subject: "Your test email from Quieter",
        text: `You sent this test from Quieter Console to verify delivery from ${domain.name}.`,
        to: [account.email],
      }),
      organizationId: input.organizationId,
    });
  } catch (error) {
    if (!(error instanceof OrganizationMailSendError) || error.status >= 500) {
      throw error;
    }
    if (error.status === 409) {
      throw new ORPCError("CONFLICT", {
        data: { idempotencyConflict: error.code === "idempotency_conflict" },
        message:
          error.code === "send_uncertain"
            ? "This test may still be sending. Check your email before retrying."
            : error.message,
      });
    }
    throw new ORPCError(error.status === 403 ? "FORBIDDEN" : "BAD_REQUEST", {
      message: error.message,
      status: error.status,
    });
  }
};
