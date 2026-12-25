export const ONBOARDING_INTENT_OPTIONS = [
  {
    id: "gmail",
    title: "Use Gmail",
  },
  {
    id: "api",
    requiresManagedBilling: true,
    title: "Send via API or MCP",
  },
  {
    id: "custom",
    requiresManagedBilling: true,
    title: "Create custom inboxes",
  },
] as const;

export type OnboardingIntentId =
  (typeof ONBOARDING_INTENT_OPTIONS)[number]["id"];

export const isOnboardingIntentId = (
  value: string
): value is OnboardingIntentId =>
  ONBOARDING_INTENT_OPTIONS.some((option) => option.id === value);

const storageKeyFor = (email: string) => `quieter-onboarding-intents:${email}`;

export const loadStoredOnboardingIntents = (
  storage: Pick<Storage, "getItem">,
  email: string
): OnboardingIntentId[] => {
  const raw = storage.getItem(storageKeyFor(email));
  if (raw === null) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (value): value is OnboardingIntentId =>
            typeof value === "string" && isOnboardingIntentId(value)
        )
      : [];
  } catch {
    return [];
  }
};
