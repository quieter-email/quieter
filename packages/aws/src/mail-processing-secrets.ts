import { configureServerEnv, serverEnv } from "@quieter/env/server";
import {
  activeSstSecretNames,
  deploymentGuardSecretNames,
  mailDatabaseSecretNames,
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

export const configureMailProcessingSecrets = () => {
  const environment = serverEnv.QUIETER_DEPLOYMENT_ENV;
  configureServerEnv({
    ...readLinkedSecrets(
      environment === "local" ? [] : deploymentGuardSecretNames[environment]
    ),
    GMAIL_LIVE_SYNC_TOKEN_SECRET: Resource.GmailLiveSyncTokenSecret.value,
    GMAIL_TOKEN_ENCRYPTION_KEY: Resource.GmailTokenEncryptionKey.value,
    GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT:
      Resource.GmailTokenEncryptionKeyCurrent.value,
    OPENROUTER_API_KEY: Resource.OpenrouterApiKey.value,
    OPENROUTER_STRICT_API_KEY: Resource.OpenrouterStrictApiKey.value,
    POLAR_ACCESS_TOKEN: Resource.PolarAccessToken.value,
    QUIETER_BACKGROUND_MODEL: Resource.QuieterBackgroundModel.value,
  });
};
