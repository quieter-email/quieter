import { withRequestDatabaseClient } from "@quieter/database/client";
import { configureServerEnv } from "@quieter/env/server";
import { drainMailDomainCleanup } from "@quieter/orpc/mail-domain/cleanup";
import { Resource } from "sst";
import { z } from "zod";

const secretBinding = z.object({ value: z.string() });

export const handler = async () => {
  configureServerEnv({
    DATABASE_URL: secretBinding.parse(Reflect.get(Resource, "DatabaseUrl"))
      .value,
    SENTRY_DSN: secretBinding.parse(Reflect.get(Resource, "SentryDsn")).value,
  });
  const { withSentry } = await import("./sentry");
  await withSentry("MailDomainCleanup", async () => {
    await withRequestDatabaseClient(drainMailDomainCleanup);
  })();
};
