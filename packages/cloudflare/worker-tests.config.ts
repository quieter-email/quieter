import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [
    cloudflareTest({
      miniflare: {
        bindings: {
          CONNECTOR_TOKEN_ENCRYPTION_KEY: "connector-token-key",
          GMAIL_PUBSUB_SUBSCRIPTION: "projects/example/subscriptions/gmail",
          GMAIL_TOKEN_ENCRYPTION_KEY: "gmail-token-key",
          GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT: "gmail-token-key-current",
          GOOGLE_GMAIL_CLIENT_ID: "gmail-client-id",
          GOOGLE_GMAIL_CLIENT_SECRET: "gmail-client-secret",
          LINEAR_CLIENT_ID: "linear-client-id",
          LINEAR_CLIENT_SECRET: "linear-client-secret",
          OPENROUTER_API_KEY: "openrouter-key",
          OPENROUTER_STRICT_API_KEY: "openrouter-strict-key",
          POLAR_ACCESS_TOKEN: "polar-access-token",
          QUIETER_GMAIL_EVENTS_ENABLED: "false",
          SST_RESOURCE_GmailLiveSyncTokenSecret: JSON.stringify({
            value: "live-sync-secret",
          }),
          // Never send worker test errors to the placeholder DSN in the type generation config.
          SST_RESOURCE_SentryDsn: "",
        },
        r2Buckets: { LocalMailStorage: "quieter-local-mail" },
        serviceBindings: {
          GmailProcessingWorker: () => new Response(null, { status: 503 }),
          MAIL_MAINTENANCE: () => new Response(null, { status: 503 }),
        },
      },
      wrangler: { configPath: "./wrangler.types.jsonc" },
    }),
  ],
  test: {
    // Vitest 5.1 defaults fsModuleCache to true, causing @cloudflare/vitest-plugin
    // to inline all warm modules into one WebSocket frame past workerd's 32 MiB cap.
    fsModuleCache: false,
    include: ["tests/**/*.test.ts"],
  },
});
