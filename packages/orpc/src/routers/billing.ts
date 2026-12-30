import { ORPCError } from "@orpc/server";
import {
  createBillingCheckout,
  createBillingPortal,
  getBillingOverview,
  syncBillingCheckout,
  updateAccountUsageSettings,
  takeOverOrganizationBilling,
} from "@quieter/billing";
import { hasUserBillingFeature } from "@quieter/billing/entitlements";
import {
  preflightAccountDeletion,
  preflightOrganizationDeletion,
  resumeAccountBilling,
} from "@quieter/billing/lifecycle";
import {
  billingProductIdSchema,
  MAX_OVERAGE_LIMIT_CENTS,
} from "@quieter/billing/plans";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import { z } from "zod";

import { getRequestHeaders } from "../context";
import { assertUserOrganizationMember } from "../mail-domain/service";
import {
  browserSessionProcedure,
  protectedProcedure,
  setupProcedure,
} from "./base";

export const billingRouter = {
  assistantAccess: protectedProcedure
    .route({ method: "GET" })
    .input(z.object({ organizationId: z.string().trim().min(1) }))
    .handler(async ({ context, input }) => {
      const entitlement = await hasUserBillingFeature({
        feature: "aiChat",
        organizationId: input.organizationId,
        userId: context.userId,
      });
      return { hasAccess: entitlement.hasAccess };
    }),

  createCheckout: setupProcedure
    .input(
      z.object({
        organizationId: z.string().trim().min(1).optional(),
        product: billingProductIdSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await createBillingCheckout({
          customerEmail: context.user.email,
          customerName: context.user.name,
          headers: getRequestHeaders(context),
          organizationId: input.organizationId,
          product: input.product,
          userId: context.userId,
        })
    ),

  createPortal: setupProcedure
    .input(
      z.object({
        organizationId: z.string().trim().min(1).optional(),
      })
    )
    .handler(
      async ({ context, input }) =>
        await createBillingPortal({
          headers: getRequestHeaders(context),
          organizationId: input.organizationId,
          userId: context.userId,
        })
    ),

  deletionPreflight: browserSessionProcedure
    .input(z.object({ organizationId: z.string().trim().min(1).optional() }))
    .handler(async ({ context, errors, input }) => {
      if (input.organizationId === undefined) {
        return { blocker: await preflightAccountDeletion(context.userId) };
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

  syncCheckout: setupProcedure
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
      // Each payer gets their own notices, so payers cannot alternate.
      const { allowed } = await consumeRateLimit({
        key: `billing:takeover:${input.organizationId}`,
        limit: 3,
        windowMs: 86_400_000,
      });
      if (!allowed) {
        throw new ORPCError("TOO_MANY_REQUESTS", {
          message:
            "This team's billing changed several times today. Try again tomorrow.",
        });
      }
      return await takeOverOrganizationBilling({
        organizationId: input.organizationId,
        userId: context.userId,
      });
    }),

  updateAccountUsageSettings: browserSessionProcedure
    .input(
      z.object({
        monthlyOverageLimitCents: z
          .number()
          .int()
          .min(0)
          .max(MAX_OVERAGE_LIMIT_CENTS)
          .nullable(),
        overageEnabled: z.boolean(),
      })
    )
    .handler(async ({ context, input }) => {
      await updateAccountUsageSettings({
        monthlyOverageLimitMicroCents:
          input.monthlyOverageLimitCents === null
            ? null
            : input.monthlyOverageLimitCents * 1_000_000,
        overageEnabled: input.overageEnabled,
        userId: context.userId,
      });
      return { saved: true };
    }),
};
