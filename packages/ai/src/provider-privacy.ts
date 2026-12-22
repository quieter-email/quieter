import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { serverEnv } from "@quieter/env/server";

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
