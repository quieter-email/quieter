import {
  getOrganizationMailUsageOverview,
  updateOrganizationMailUsageSettings,
} from "@quieter/billing/organization-mail-usage";
import { MAX_TOP_UP_LIMIT_CENTS } from "@quieter/billing/plans";
import { z } from "zod";

import {
  assertUserCanManageOrganizationSettings,
  assertUserOrganizationMember,
} from "../mail-domain/service";
import { browserSessionProcedure, protectedProcedure } from "./base";

const microCentsPerCent = 1_000_000;

const toCents = (microCents: number | null) =>
  microCents === null || microCents === undefined
    ? null
    : microCents / microCentsPerCent;

const serializeOverview = async (organizationId: string, userId: string) => {
  const overview = await getOrganizationMailUsageOverview(
    organizationId,
    userId
  );

  return {
    canRaiseLimits: overview.canRaiseLimits,
    hasAccess: overview.hasAccess,
    hasUnlimitedAccess: overview.hasUnlimitedAccess,
    includedManagedUsageCents: toCents(overview.includedSesUsageMicroCents),
    managedUsageRates: overview.managedUsageRates,
    period: {
      end: overview.period.end.toISOString(),
      start: overview.period.start.toISOString(),
    },
    remainingIncludedManagedUsageCents: toCents(
      overview.remainingIncludedSesUsageMicroCents
    ),
    settings: {
      alertMilestonePercents: overview.settings.alertMilestonePercents,
      monthlyOverageLimitCents: toCents(
        overview.settings.monthlyOverageLimitMicroCents
      ),
      overageEnabled: overview.settings.overageEnabled,
      revision: overview.settings.revision,
    },
    usage: {
      billableCostCents: toCents(overview.usage.beyondPlanMicroCents),
      breakdown: overview.usage.breakdown.map((item) => ({
        costCents: item.costMicroCents / microCentsPerCent,
        kind: item.kind,
      })),
      managedUsageCostCents: toCents(overview.usage.sesCostMicroCents),
    },
  };
};

export const organizationMailUsageRouter = {
  overview: protectedProcedure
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

      return await serializeOverview(input.organizationId, context.userId);
    }),

  updateSettings: browserSessionProcedure
    .input(
      z
        .object({
          alertMilestonePercents: z
            .array(z.number().int().min(1).max(100))
            .min(1)
            .max(10)
            .optional(),
          organizationId: z.string().trim().min(1),
          spending: z
            .object({
              expectedRevision: z.iso.datetime().nullable(),
              monthlyOverageLimitCents: z
                .number()
                .int()
                .min(0)
                .max(MAX_TOP_UP_LIMIT_CENTS)
                .nullable()
                .optional(),
              overageEnabled: z.boolean().optional(),
            })
            .optional(),
        })
        .refine(
          (input) =>
            input.alertMilestonePercents !== undefined ||
            input.spending?.monthlyOverageLimitCents !== undefined ||
            input.spending?.overageEnabled !== undefined,
          { message: "Choose a setting to update." }
        )
    )
    .handler(async ({ context, input }) => {
      await assertUserCanManageOrganizationSettings({
        organizationId: input.organizationId,
        userId: context.userId,
      });
      const limitCents = input.spending?.monthlyOverageLimitCents;
      await updateOrganizationMailUsageSettings({
        actorUserId: context.userId,
        alertMilestonePercents: input.alertMilestonePercents,
        organizationId: input.organizationId,
        spending:
          input.spending === undefined
            ? undefined
            : {
                expectedRevision: input.spending.expectedRevision,
                monthlyOverageLimitMicroCents:
                  typeof limitCents === "number"
                    ? limitCents * microCentsPerCent
                    : limitCents,
                overageEnabled: input.spending.overageEnabled,
              },
      });

      return await serializeOverview(input.organizationId, context.userId);
    }),
};
