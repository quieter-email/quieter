import { configureServerEnv, serverEnv } from "@quieter/env/server";
import {
  activeSstSecretNames,
  mailDatabaseSecretNames,
  mailProcessingSecretNames,
  usageLimitSecretNames,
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
  const environment = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (environment !== "staging" && serverEnv.DATABASE_URL) {
    return;
  }
  configureServerEnv(readLinkedSecrets(mailDatabaseSecretNames(environment)));
};

export const configureUsageLimitSecrets = () => {
  configureServerEnv(
    readLinkedSecrets(usageLimitSecretNames(serverEnv.QUIETER_DEPLOYMENT_ENV))
  );
};

export const configureMailProcessingSecrets = () => {
  configureServerEnv(
    readLinkedSecrets(
      mailProcessingSecretNames(serverEnv.QUIETER_DEPLOYMENT_ENV)
    )
  );
};
