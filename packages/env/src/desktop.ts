import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

import {
  httpUrl,
  throwEnvironmentValidationError,
  webSocketUrl,
} from "./schema";
import { businessSettings, operatorDomain } from "./self-host";

export const getDesktopBuildSettings = (
  environment: Record<string, string | undefined>
) => {
  if (
    !Object.keys(environment).some((name) => name.startsWith("SELF_HOST_")) &&
    environment.VITE_QUIETER_SELF_HOSTED !== "true"
  ) {
    return null;
  }
  const parsed = businessSettings
    .pick({
      SELF_HOST_BRAND: true,
      SELF_HOST_PRIVACY_URL: true,
      SELF_HOST_SITE_URL: true,
      SELF_HOST_SUPPORT_EMAIL: true,
      SELF_HOST_TERMS_URL: true,
    })
    .extend({
      SELF_HOST_API_DOMAIN: operatorDomain,
      SELF_HOST_DESKTOP: z.literal("true"),
      SELF_HOST_DOMAIN: operatorDomain,
      SELF_HOST_LIVE_DOMAIN: operatorDomain,
      SELF_HOST_PROFILE: z.literal("business"),
    })
    .safeParse(environment);
  if (!parsed.success) {
    throw new Error(
      `Invalid self-hosted desktop settings: ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}`
    );
  }
  const settings = parsed.data;
  return {
    client: {
      VITE_LOGO_DEV_PUBLISHABLE_KEY: "",
      VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: "",
      VITE_QUIETER_BRAND: settings.SELF_HOST_BRAND,
      VITE_QUIETER_LOCAL_TELEMETRY: "false",
      VITE_QUIETER_MAIL_API_ORIGIN: `https://${settings.SELF_HOST_API_DOMAIN}`,
      VITE_QUIETER_PREVIEW_PERSONAS_ENABLED: "false",
      VITE_QUIETER_PRIVACY_URL: settings.SELF_HOST_PRIVACY_URL,
      VITE_QUIETER_SELF_HOSTED: "true",
      VITE_QUIETER_SELF_HOST_AUTH_MAIL: "true",
      VITE_QUIETER_SELF_HOST_BUSINESS: "true",
      VITE_QUIETER_SELF_HOST_GMAIL: "true",
      VITE_QUIETER_SELF_HOST_LIVE: "true",
      VITE_QUIETER_SELF_HOST_MANAGED: "true",
      VITE_QUIETER_SITE_URL: settings.SELF_HOST_SITE_URL,
      VITE_QUIETER_SUPPORT_EMAIL: settings.SELF_HOST_SUPPORT_EMAIL,
      VITE_QUIETER_TERMS_URL: settings.SELF_HOST_TERMS_URL,
      VITE_SENTRY_DSN: "",
    },
    endpoints: {
      DESKTOP_MAIL_UPDATES_URL: `wss://${settings.SELF_HOST_LIVE_DOMAIN}/mail/live`,
      DESKTOP_SERVER_URL: `https://${settings.SELF_HOST_DOMAIN}`,
    },
  };
};

const serverOrigin = httpUrl.refine((value) => {
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    url.pathname === "/" &&
    (url.protocol === "https:" ||
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
  );
}, "Desktop server must be an HTTPS origin or a loopback development origin.");

export const createDesktopEnv = (runtimeEnv: object) => {
  const read = (name: string) => {
    const value: unknown = Reflect.get(runtimeEnv, name);
    return typeof value === "string" ? value : undefined;
  };

  if (
    Boolean(read("DESKTOP_SERVER_URL")?.trim()) !==
    Boolean(read("DESKTOP_MAIL_UPDATES_URL")?.trim())
  ) {
    throw new Error(
      "Set DESKTOP_SERVER_URL and DESKTOP_MAIL_UPDATES_URL together."
    );
  }

  return createEnv({
    emptyStringAsUndefined: true,
    onValidationError: throwEnvironmentValidationError,
    runtimeEnvStrict: {
      DESKTOP_MAIL_UPDATES_URL: read("DESKTOP_MAIL_UPDATES_URL"),
      DESKTOP_SERVER_URL: read("DESKTOP_SERVER_URL"),
      ELECTRON_RENDERER_URL: read("ELECTRON_RENDERER_URL"),
    },
    server: {
      DESKTOP_MAIL_UPDATES_URL: webSocketUrl
        .refine((value) => {
          const url = new URL(value);
          return (
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash &&
            (url.protocol === "wss:" ||
              ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
          );
        }, "Live updates must use WSS or a loopback development connection.")
        .default("wss://updates.quieter.email/mail/live"),
      DESKTOP_SERVER_URL: serverOrigin.default("https://quieter.email"),
      ELECTRON_RENDERER_URL: serverOrigin
        .refine((value) => {
          const url = new URL(value);
          return (
            url.protocol === "http:" &&
            ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
          );
        }, "Desktop development renderer must use a loopback HTTP origin.")
        .optional(),
    },
  });
};
