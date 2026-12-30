import { createWebClientEnv } from "@quieter/env/client";

export const clientEnv = createWebClientEnv(import.meta.env);

const selfHosted = clientEnv.VITE_QUIETER_SELF_HOSTED === "true";

const managed =
  !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_MANAGED === "true";
const gmail = !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_GMAIL === "true";

export const mailFeatures = {
  addMailbox: gmail || managed,
  assistant: !selfHosted,
  authMail:
    !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_AUTH_MAIL === "true",
  backgroundActions: !selfHosted,
  billing: !selfHosted,
  changeEmail: !selfHosted,
  deferredDelivery: !selfHosted,
  gmail,
  liveUpdates: managed || clientEnv.VITE_QUIETER_SELF_HOST_LIVE === "true",
  managed,
  mcp: !selfHosted,
  objectStorage: !selfHosted,
  webhooks: !selfHosted,
} as const;
