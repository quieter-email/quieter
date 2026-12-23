import { createHash } from "node:crypto";

import { serverEnv } from "@quieter/env/server";

export const isAllowedWebhookUrl = (url: string) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging") {
    return true;
  }
  const digest = createHash("sha256").update(url).digest("hex");
  return (
    serverEnv.QUIETER_STAGING_WEBHOOK_SHA256?.split(",").some(
      (entry) => entry.trim() === digest
    ) ?? false
  );
};

export const hasPublicWebhookTransport = () =>
  globalThis.navigator?.userAgent === "Cloudflare-Workers" &&
  (serverEnv.QUIETER_DEPLOYMENT_ENV === "production" ||
    (serverEnv.QUIETER_DEPLOYMENT_ENV === "staging" &&
      Boolean(serverEnv.QUIETER_STAGING_WEBHOOK_SHA256)));
