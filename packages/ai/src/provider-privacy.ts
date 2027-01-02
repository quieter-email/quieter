import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { requireServerEnv, serverEnv } from "@quieter/env/server";

export const getProviderAttribution = () => {
  if (serverEnv.QUIETER_SELF_HOSTED !== true) {
    return { "HTTP-Referer": "https://quieter.email", "X-Title": "quieter" };
  }
  const url = new URL(requireServerEnv("BETTER_AUTH_URL"));
  return {
    "HTTP-Referer": url.origin,
    "X-Title": /^[ -~]+$/u.test(serverEnv.BETTER_AUTH_APP_NAME)
      ? serverEnv.BETTER_AUTH_APP_NAME
      : url.hostname,
  };
};

// OpenRouter's zdr filter also admits safety retention unless a key guardrail excludes it.
export const privateProviderRouting = {
  data_collection: "deny",
  zdr: true,
} as const;

export const getInferenceKey = (billing: AiBillingContext) => {
  const strict = billing.kind === "team" && billing.strictAiPrivacy === true;
  const key = strict
    ? serverEnv.OPENROUTER_STRICT_API_KEY
    : serverEnv.OPENROUTER_API_KEY;
  if (!key || (strict && key === serverEnv.OPENROUTER_API_KEY)) {
    throw new Error("AI features are temporarily unavailable.");
  }
  return key;
};
