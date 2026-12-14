import { TERMS_VERSION } from "@quieter/env/public";
import { z } from "zod";

import { starterMailActionSelectionSchema } from "../mail-agent/contracts";
import { completeOnboarding, getOnboardingState } from "../onboarding/service";
import { setupProcedure } from "./base";

export const onboardingRouter = {
  complete: setupProcedure
    .input(
      z.object({
        acceptedTerms: z.literal(true),
        defaultWorkspace: z.enum(["mail", "console"]).optional(),
        name: z.string().trim().min(1).max(120),
        starterActions: starterMailActionSelectionSchema.optional(),
        team: z
          .object({
            id: z.string().min(1),
            name: z.string().trim().min(1).max(120),
          })
          .optional(),
        termsVersion: z.literal(TERMS_VERSION),
      })
    )
    .handler(async ({ context, input }) => {
      await completeOnboarding({
        defaultWorkspace: input.defaultWorkspace,
        name: input.name,
        starterActions: context.onboardingComplete
          ? undefined
          : input.starterActions,
        team: input.team,
        termsVersion: input.termsVersion,
        userId: context.userId,
      });

      return { completed: true };
    }),
  getState: setupProcedure
    .route({ method: "GET" })
    .input(
      z.object({ organizationId: z.string().min(1).optional() }).optional()
    )
    .handler(
      async ({ context, input }) =>
        await getOnboardingState(context.userId, input?.organizationId)
    ),
};
