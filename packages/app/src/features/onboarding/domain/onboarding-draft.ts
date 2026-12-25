import { getSafeAuthReturnTo } from "@quieter/app/lib/return-to";
import { starterMailActions } from "@quieter/orpc/mail-agent/contracts";
import { z } from "zod";

const onboardingDestinations = new Set([
  "/",
  "/console",
  "/desktop/auth",
  "/oauth/consent",
  "/oauth/login",
  "/operations",
  "/settings",
]);

export const getOnboardingReturnTo = (value: string | null | undefined) => {
  const relative = getSafeAuthReturnTo(value);
  return relative !== undefined &&
    onboardingDestinations.has(relative.split(/[?#]/u, 1)[0] ?? "")
    ? relative
    : undefined;
};

export type OnboardingStepId = "about" | "setup" | "actions";

const onboardingDraftFields = z.object({
  // Unset until the user or a sign-up link chooses, so a connected Gmail can
  // be preselected.
  intents: z.array(z.enum(["gmail", "api", "custom"])).optional(),
  name: z.string().max(120).optional(),
  organizationId: z.string().optional(),
  returnTo: z.string().optional().transform(getOnboardingReturnTo),
  // Keeps setup in the flow once reached, even after Gmail connects there.
  setupReached: z.boolean().optional(),
  starterActions: z
    .object({
      mailboxId: z.string().optional(),
      presetIds: z.array(z.enum(starterMailActions.map(({ id }) => id))),
    })
    .optional(),
  step: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  teamName: z.string().max(120),
  termsVersion: z.string().optional(),
});

export type OnboardingDraft = z.infer<typeof onboardingDraftFields>;

// Drafts saved before `setupReached` listed every step already shown.
const onboardingDraftSchema = onboardingDraftFields
  .extend({ visitedSteps: z.array(z.string()).optional() })
  .transform(({ visitedSteps, ...draft }): OnboardingDraft => ({
    ...draft,
    setupReached: draft.setupReached ?? visitedSteps?.includes("setup"),
  }));

export const loadOnboardingDraft = (
  userId: string
): OnboardingDraft | undefined => {
  try {
    const raw = globalThis.sessionStorage.getItem(
      `quieter:onboarding:v1:${userId}`
    );
    const result =
      raw === null ? null : onboardingDraftSchema.safeParse(JSON.parse(raw));
    return result?.success === true ? result.data : undefined;
  } catch {
    return undefined;
  }
};

export const storeOnboardingDraft = (
  userId: string,
  draft: OnboardingDraft | null
) => {
  try {
    const key = `quieter:onboarding:v1:${userId}`;
    if (draft === null) {
      globalThis.sessionStorage.removeItem(key);
    } else {
      globalThis.sessionStorage.setItem(key, JSON.stringify(draft));
    }
    return true;
  } catch {
    return false;
  }
};
