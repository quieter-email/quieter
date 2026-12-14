import { activeSstSecretNames, sstSecretNames } from "@quieter/env/sst-secrets";
import type { SstSecretName } from "@quieter/env/sst-secrets";

import type { DeploymentContext } from "./runtime";
import { production } from "./stage";
import type { SecretBindings, SecretResources } from "./types";

const directOnlySecretNames = new Set<SstSecretName>([
  "DATABASE_URL",
  "MAIL_INGEST_TOKEN",
]);

const optionalSecretNames = new Set<SstSecretName>([
  "IMAP_CREDENTIAL_SECRET",
  "IMAP_GATEWAY_TOKEN",
]);

const isSecretName = (name: string): name is SstSecretName =>
  Object.hasOwn(sstSecretNames, name);

export const requireSecretResource = (
  secretResources: SecretResources,
  name: keyof typeof activeSstSecretNames
) => {
  const secret = secretResources[name];
  if (secret === undefined) {
    throw new Error(`SST secret ${sstSecretNames[name]} is not declared`);
  }

  return secret;
};

export const requireSecretBinding = (
  secretBindings: SecretBindings,
  name: keyof typeof activeSstSecretNames
) => {
  const binding = secretBindings[name];
  if (binding === undefined) {
    throw new Error(`Cloudflare secret binding ${name} is not declared`);
  }

  return binding;
};

export const createSecretInfrastructure = (
  gmailBodyStorageEnabled: boolean,
  agentInboxRollout: DeploymentContext["env"]["QUIETER_AGENT_INBOX_ROLLOUT"]
) => {
  const secretResources: SecretResources = {};
  for (const [environmentName, secretName] of Object.entries(sstSecretNames)) {
    if (environmentName === "AGENT_WEBHOOK_ENCRYPTION_KEY" && !production) {
      continue;
    }
    if (!isSecretName(environmentName)) {
      throw new Error(`Unknown SST secret environment name ${environmentName}`);
    }
    secretResources[environmentName] = new sst.Secret(
      secretName,
      optionalSecretNames.has(environmentName) ||
        (environmentName === "AGENT_WEBHOOK_ENCRYPTION_KEY" &&
          agentInboxRollout === "off") ||
        (environmentName === "GMAIL_BODY_ENCRYPTION_KEY" &&
          !gmailBodyStorageEnabled)
        ? ""
        : undefined
    );
  }

  const secretBindings: SecretBindings = {};
  for (const [environmentName, secret] of Object.entries(secretResources)) {
    if (!isSecretName(environmentName)) {
      throw new Error(`Unknown SST secret environment name ${environmentName}`);
    }
    if (
      !Object.hasOwn(activeSstSecretNames, environmentName) ||
      directOnlySecretNames.has(environmentName)
    ) {
      continue;
    }
    const value = secret.value.apply((keys) => {
      if (
        environmentName === "GMAIL_BODY_ENCRYPTION_KEY" &&
        gmailBodyStorageEnabled &&
        !/^[\da-f]{64}(?:,[\da-f]{64})*$/iu.test(keys)
      ) {
        throw new Error("GmailBodyEncryptionKey requires 32-byte hex keys.");
      }
      if (
        environmentName === "AGENT_WEBHOOK_ENCRYPTION_KEY" &&
        (agentInboxRollout !== "off" || keys !== "") &&
        !/^[\da-f]{64}(?:,[\da-f]{64})*$/iu.test(keys)
      ) {
        throw new Error("AgentWebhookEncryptionKey requires 32-byte hex keys.");
      }
      return keys;
    });
    secretBindings[environmentName] = new sst.Linkable(environmentName, {
      include: [
        sst.cloudflare.binding({
          properties: { text: value },
          type: "secretTextBindings",
        }),
      ],
      properties: {},
    });
  }

  return { secretBindings, secretResources };
};
