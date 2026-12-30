import {
  createBillingCheckout,
  createBillingPortal,
  createCreditsCheckout,
  getBillingOverview,
  syncBillingCheckout,
  takeOverOrganizationBilling,
} from "@quieter/billing";
import { hasUserBillingFeature } from "@quieter/billing/entitlements";
import { updateIncomingMailLimit } from "@quieter/billing/incoming-mail";
import {
  preflightAccountDeletion,
  preflightOrganizationDeletion,
  resumeAccountBilling,
} from "@quieter/billing/lifecycle";
import {
  billingProductIdSchema,
  MAX_TOP_UP_LIMIT_CENTS,
} from "@quieter/billing/plans";
import {
  confirmTopUp,
  topUpAmountSchema,
  updateAutoTopUp,
} from "@quieter/billing/top-ups";
import { z } from "zod";

import { assertRateLimit } from "../abuse-protection";
import { getRequestHeaders } from "../context";
import { assertTeamActive } from "../gmail-live/team";
import { assertUserOrganizationMember } from "../mail-domain/service";
import {
  browserSessionProcedure,
  protectedProcedure,
  setupProcedure,
} from "./base";

/** These calls reach the payment provider, which limits all of us together. */
const assertPaymentRateLimit = async (userId: string) => {
  await assertRateLimit({
    key: `billing:payment:${userId}`,
    limit: 20,
    windowMs: 60_000,
  });
};
const paymentProcedure = setupProcedure.use(async ({ context, next }) => {
  await assertPaymentRateLimit(context.userId);
  return await next();
});
const creditsProcedure = browserSessionProcedure.use(
  async ({ context, next }) => {
    await assertPaymentRateLimit(context.userId);
    return await next();
  }
);

export const billingRouter = {
  assistantAccess: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ organizationId: z.string().trim().min(1) }))
    .handler(async ({ context, input }) => {
      await assertTeamActive(input.organizationId);
      const entitlement = await hasUserBillingFeature({
        feature: "aiChat",
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return { hasAccess: entitlement.hasAccess };
    }),

  confirmTopUp: creditsProcedure
    .input(z.object({ id: z.uuid() }))
    .handler(
      async ({ context, input }) =>
        await confirmTopUp({ id: input.id, userId: context.userId })
    ),

  createCheckout: paymentProcedure
    .input(
      z.object({
        organizationId: z.string().trim().min(1).optional(),
        product: billingProductIdSchema,
      })
    )
    .handler(async ({ context, input }) => {
      await assertTeamActive(input.organizationId ?? null);
      return await createBillingCheckout({
        customerEmail: context.user.email,
        customerName: context.user.name,
        headers: getRequestHeaders(context),
        organizationId: input.organizationId,
        product: input.product,
        userId: context.userId,
      });
    }),

  createCreditsCheckout: creditsProcedure
    .input(z.object({ amountCents: topUpAmountSchema }))
    .handler(
      async ({ context, input }) =>
        await createCreditsCheckout({
          amountCents: input.amountCents,
          customerEmail: context.user.email,
          headers: getRequestHeaders(context),
          userId: context.userId,
        })
    ),

  createPortal: paymentProcedure
    .input(
      z.object({
        organizationId: z.string().trim().min(1).optional(),
      })
    )
    .handler(async ({ context, input }) => {
      await assertTeamActive(input.organizationId ?? null);
      return await createBillingPortal({
        headers: getRequestHeaders(context),
        organizationId: input.organizationId,
        userId: context.userId,
      });
    }),

  deletionPreflight: browserSessionProcedure
    .input(z.object({ organizationId: z.string().trim().min(1).optional() }))
    .handler(async ({ context, errors, input }) => {
      await assertRateLimit({
        key: `billing:payment:${context.userId}`,
        limit: 20,
        windowMs: 60_000,
      });
      if (input.organizationId === undefined) {
        return await preflightAccountDeletion(context.userId);
      }
      const membership = await assertUserOrganizationMember({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      if (!membership.role.split(",").includes("owner")) {
        throw errors.FORBIDDEN({
          message: "Only a team owner can delete the team.",
        });
      }
      return {
        blocker: await preflightOrganizationDeletion(input.organizationId),
        endsPlan: false,
        unusedCreditCents: 0,
      };
    }),

  overview: setupProcedure.handler(
    async ({ context }) =>
      await getBillingOverview({
        userId: context.userId,
      })
  ),

  resumeAccountBilling: browserSessionProcedure.handler(
    async ({ context }) => await resumeAccountBilling(context.userId)
  ),

  syncCheckout: paymentProcedure
    .input(
      z.object({
        checkoutId: z.uuid(),
      })
    )
    .handler(
      async ({ context, input }) =>
        await syncBillingCheckout({
          checkoutId: input.checkoutId,
          userId: context.userId,
        })
    ),

  takeOverBilling: browserSessionProcedure
    .input(z.object({ organizationId: z.string().trim().min(1) }))
    .handler(async ({ context, input }) => {
      await assertTeamActive(input.organizationId ?? null);
      return await takeOverOrganizationBilling({
        organizationId: input.organizationId,
        userId: context.userId,
      });
    }),

  updateAutoTopUp: browserSessionProcedure
    .input(
      z.object({
        amountCents: topUpAmountSchema,
        enabled: z.boolean(),
        monthlyLimitCents: z.number().int().min(0).max(MAX_TOP_UP_LIMIT_CENTS),
        thresholdCents: z.number().int().min(100).max(10_000),
      })
    )
    .handler(async ({ context, input }) => {
      await updateAutoTopUp({ ...input, userId: context.userId });
      return { saved: true };
    }),

  updateIncomingMailLimit: browserSessionProcedure
    .input(
      z.object({
        limitCents: z.number().int().min(0).max(MAX_TOP_UP_LIMIT_CENTS),
      })
    )
    .handler(async ({ context, input }) => {
      await updateIncomingMailLimit({ ...input, userId: context.userId });
      return { saved: true };
    }),
};
