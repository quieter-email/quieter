import { withRequestDatabaseClient } from "@quieter/database/client";
import { drainMailDomainCleanup } from "@quieter/orpc/mail-domain/cleanup";

import { configureMailDatabaseSecrets } from "./mail-processing-secrets";

export const handler = async () => {
  configureMailDatabaseSecrets();
  const { withSentry } = await import("./sentry");
  await withSentry("MailDomainCleanup", async () => {
    await withRequestDatabaseClient(drainMailDomainCleanup);
  })();
};
