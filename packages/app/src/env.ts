import { createWebClientEnv } from "@quieter/env/client";

export const clientEnv = createWebClientEnv(import.meta.env);

export const selfHosted = clientEnv.VITE_QUIETER_SELF_HOSTED === "true";

const business =
  selfHosted && clientEnv.VITE_QUIETER_SELF_HOST_BUSINESS === "true";
export const appName = (business && clientEnv.VITE_QUIETER_BRAND) || "quieter";
export const supportEmail = selfHosted
  ? clientEnv.VITE_QUIETER_SUPPORT_EMAIL
  : "support@quieter.email";
export const siteUrl = selfHosted ? clientEnv.VITE_QUIETER_SITE_URL : "/home";
export const termsUrl = selfHosted
  ? clientEnv.VITE_QUIETER_TERMS_URL
  : "/terms";
export const privacyUrl = selfHosted
  ? clientEnv.VITE_QUIETER_PRIVACY_URL
  : "/privacy";

const managed =
  !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_MANAGED === "true";
const gmail = !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_GMAIL === "true";

export const mailFeatures = {
  addMailbox: gmail || managed,
  assistant: !selfHosted,
  authMail:
    !selfHosted || clientEnv.VITE_QUIETER_SELF_HOST_AUTH_MAIL === "true",
  backgroundActions: !selfHosted,
  billing: !selfHosted || business,
  changeEmail: !selfHosted,
  deferredDelivery: !selfHosted,
  gmail,
  liveUpdates: managed || clientEnv.VITE_QUIETER_SELF_HOST_LIVE === "true",
  managed,
  mcp: !selfHosted,
  objectStorage: !selfHosted,
  webhooks: !selfHosted,
} as const;
