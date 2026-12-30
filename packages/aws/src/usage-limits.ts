import { withRequestDatabaseClient } from "@quieter/database/client";

import { configureUsageLimitSecrets } from "./mail-processing-secrets";

export const handler = async () => {
  configureUsageLimitSecrets();
  const { withSentry } = await import("./sentry");
  await withSentry("UsageLimits", async () => {
    const [{ enforceInboundMailLimits }, { pruneFreeGmailCopies }] =
      await Promise.all([
        import("@quieter/orpc/mail-domain/inbound-pause"),
        import("@quieter/orpc/gmail-free-usage"),
      ]);
    // The job runs every 15 minutes. Summing stored mail once an hour is enough.
    const hourly = new Date().getUTCMinutes() < 15;
    await withRequestDatabaseClient(async () => {
      if (hourly) {
        await pruneFreeGmailCopies();
      }
      await enforceInboundMailLimits({ checkStorage: hourly });
    });
  })();
};
