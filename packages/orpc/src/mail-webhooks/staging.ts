import { serverEnv } from "@quieter/env/server";

export const hasPublicWebhookTransport = () =>
  globalThis.navigator?.userAgent === "Cloudflare-Workers" &&
  (serverEnv.QUIETER_DEPLOYMENT_ENV === "production" ||
    serverEnv.QUIETER_DEPLOYMENT_ENV === "staging");
