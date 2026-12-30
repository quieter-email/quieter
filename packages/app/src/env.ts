import { createWebClientEnv } from "@quieter/env/client";

export const clientEnv = createWebClientEnv(import.meta.env);

const selfHosted = clientEnv.VITE_QUIETER_SELF_HOSTED === "true";

export const mailFeatures = {
  assistant: !selfHosted,
  authMail:
    !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_AUTH_MAIL === "true",
  backgroundActions: !selfHosted,
  billing: !selfHosted,
  changeEmail: !selfHosted,
  deferredDelivery: !selfHosted,
  gmail: !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_GMAIL === "true",
  liveUpdates: !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_LIVE === "true",
  managed: !selfHosted,
  objectStorage: !selfHosted,
} as const;
