import { configureServerEnv, serverEnv } from "@quieter/env/server";
import {
  activeSstSecretNames,
  mailDatabaseSecretNames,
  mailProcessingSecretNames,
} from "@quieter/env/sst-secrets";
import { Resource } from "sst";
import { z } from "zod";

const secretBinding = z.object({ value: z.string() });

const readLinkedSecrets = (
  names: readonly (keyof typeof activeSstSecretNames)[]
) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      secretBinding.parse(Reflect.get(Resource, activeSstSecretNames[name]))
        .value,
    ])
  );

export const configureMailDatabaseSecrets = () => {
  if (
    serverEnv.QUIETER_SELF_HOST_MANAGED === true &&
    serverEnv.QUIETER_SELF_HOSTED === true
  ) {
    configureServerEnv(readLinkedSecrets(["DATABASE_URL"]));
    return;
  }
  const environment = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (environment !== "staging" && serverEnv.DATABASE_URL) {
    return;
  }
  configureServerEnv(readLinkedSecrets(mailDatabaseSecretNames(environment)));
};

export const configureMailProcessingSecrets = () => {
  configureServerEnv(
    readLinkedSecrets(
      serverEnv.QUIETER_SELF_HOST_MANAGED === true &&
        serverEnv.QUIETER_SELF_HOSTED === true
        ? [
            "DATABASE_URL",
            "GMAIL_LIVE_SYNC_TOKEN_SECRET",
            ...(serverEnv.QUIETER_SELF_HOST_BUSINESS === true
              ? (["POLAR_ACCESS_TOKEN"] as const)
              : []),
            "R2_ACCESS_KEY_ID",
            "R2_SECRET_ACCESS_KEY",
          ]
        : mailProcessingSecretNames(serverEnv.QUIETER_DEPLOYMENT_ENV)
    )
  );
};
