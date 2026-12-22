import { configureServerEnv, serverEnv } from "@quieter/env/server";
import {
  activeSstSecretNames,
  deploymentGuardSecretNames,
} from "@quieter/env/sst-secrets";
import { Resource } from "sst";
import { z } from "zod";

const secretBinding = z.object({ value: z.string() });

const readDeploymentGuardSecrets = () => {
  const environment = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (environment === "local") {
    return {};
  }
  return Object.fromEntries(
    deploymentGuardSecretNames[environment].map((name) => [
      name,
      secretBinding.parse(Reflect.get(Resource, activeSstSecretNames[name]))
        .value,
    ])
  );
};

export const configureMailProcessingSecrets = () => {
  configureServerEnv({
    ...readDeploymentGuardSecrets(),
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
