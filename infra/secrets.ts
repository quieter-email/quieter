import {
  activeSstSecretNames,
  deploymentGuardSecretNames,
  mailDatabaseSecretNames,
  sstSecretNames,
} from "@quieter/env/sst-secrets";
import type { SstSecretName } from "@quieter/env/sst-secrets";

import type { DeploymentContext } from "./runtime";
import { deploymentEnvironment, production, staging } from "./stage";
import type { SecretBindings, SecretResources } from "./types";

const directOnlySecretNames = new Set<SstSecretName>([
  "DATABASE_URL",
  "MAIL_INGEST_TOKEN",
]);

const optionalSecretNames = new Set<SstSecretName>([
  "IMAP_CREDENTIAL_SECRET",
  "IMAP_GATEWAY_TOKEN",
]);

const guardSecretNames: ReadonlySet<SstSecretName> = new Set(
  Object.values(deploymentGuardSecretNames).flat()
);
const activeGuardSecretNames: readonly SstSecretName[] =
  deploymentEnvironment === "local"
    ? []
    : deploymentGuardSecretNames[deploymentEnvironment];

const googleSubjects = /^\d+(?:,\d+)*$/u;
const stagingSecretFormats: Partial<Record<SstSecretName, RegExp>> = {
  APP_SITE_PASSWORD: /\S/u,
  QUIETER_PERSONAL_GMAIL_SUBJECT: /^\d+$/u,
  QUIETER_STAGING_CONNECTOR_ACCOUNTS:
    /^(?:[a-z_]+:[^\s,]+(?:,[a-z_]+:[^\s,]+)*)?$/u,
  QUIETER_STAGING_DATABASE_HOST: /^[a-z\d](?:[a-z\d.-]*[a-z\d])?$/u,
  QUIETER_STAGING_GMAIL_SUBJECTS: googleSubjects,
  QUIETER_STAGING_RECIPIENTS: /^[^\s,@*]+@[^\s,@*]+(?:,[^\s,@*]+@[^\s,@*]+)*$/u,
  QUIETER_STAGING_WEBHOOK_SHA256: /^(?:[\da-f]{64}(?:,[\da-f]{64})*)?$/u,
};

const isOptionalGuardSecret = (name: SstSecretName) =>
  guardSecretNames.has(name) &&
  (!staging ||
    name === "QUIETER_STAGING_CONNECTOR_ACCOUNTS" ||
    name === "QUIETER_STAGING_WEBHOOK_SHA256");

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

export const getDeploymentGuardBindings = (secretBindings: SecretBindings) =>
  activeGuardSecretNames.map((name) => {
    const binding = secretBindings[name];
    if (binding === undefined) {
      throw new Error(`Cloudflare secret binding ${name} is not declared`);
    }
    return binding;
  });

export const getMailDatabaseResources = (secretResources: SecretResources) =>
  mailDatabaseSecretNames(deploymentEnvironment).map((name) =>
    requireSecretResource(secretResources, name)
  );

export const getDeploymentGuardResources = (secretResources: SecretResources) =>
  activeGuardSecretNames.map((name) => {
    const secret = secretResources[name];
    if (secret === undefined) {
      throw new Error(`SST secret ${sstSecretNames[name]} is not declared`);
    }
    return secret;
  });

const requireSeparateGoogleAccounts = (
  resources: SecretResources,
  projectNumber: string | undefined
) => {
  const value = (name: keyof typeof activeSstSecretNames) =>
    requireSecretResource(resources, name).value;
  return $util
    .all([
      value("GOOGLE_AUTH_CLIENT_ID"),
      value("GOOGLE_AUTH_CLIENT_SECRET"),
      value("GOOGLE_GMAIL_CLIENT_ID"),
      value("GOOGLE_GMAIL_CLIENT_SECRET"),
      value("QUIETER_PERSONAL_GMAIL_SUBJECT"),
      value("QUIETER_STAGING_GMAIL_SUBJECTS"),
    ])
    .apply(([authId, authSecret, gmailId, gmailSecret, personal, subjects]) => {
      if (authId === gmailId || authSecret === gmailSecret) {
        throw new Error(
          "Staging Google sign-in and Gmail must use different OAuth clients."
        );
      }
      // Google client IDs start with the number of the project that owns them.
      if ([authId, gmailId].some((id) => !id.startsWith(`${projectNumber}-`))) {
        throw new Error(
          "Staging Google OAuth clients must belong to the staging Google project."
        );
      }
      if (subjects.split(",").includes(personal)) {
        throw new Error(
          "The personal Gmail account cannot be a dedicated staging account."
        );
      }
      return true;
    });
};

export const createSecretInfrastructure = (env: DeploymentContext["env"]) => {
  const agentInboxRollout = env.QUIETER_AGENT_INBOX_ROLLOUT;
  const gmailBodyStorageEnabled = env.GMAIL_BODY_STORAGE_ENABLED === true;
  const secretResources: SecretResources = {};
  for (const [environmentName, secretName] of Object.entries(sstSecretNames)) {
    if (
      (!production && environmentName === "AGENT_WEBHOOK_ENCRYPTION_KEY") ||
      (staging && !Object.hasOwn(activeSstSecretNames, environmentName))
    ) {
      continue;
    }
    if (!isSecretName(environmentName)) {
      throw new Error(`Unknown SST secret environment name ${environmentName}`);
    }
    if (
      guardSecretNames.has(environmentName) &&
      !activeGuardSecretNames.includes(environmentName)
    ) {
      continue;
    }
    secretResources[environmentName] = new sst.Secret(
      secretName,
      optionalSecretNames.has(environmentName) ||
        isOptionalGuardSecret(environmentName) ||
        (environmentName === "AGENT_WEBHOOK_ENCRYPTION_KEY" &&
          agentInboxRollout === "off") ||
        (environmentName === "GMAIL_BODY_ENCRYPTION_KEY" &&
          !gmailBodyStorageEnabled)
        ? ""
        : undefined
    );
  }

  const separation = staging
    ? requireSeparateGoogleAccounts(
        secretResources,
        env.QUIETER_STAGING_GOOGLE_PROJECT_NUMBER
      )
    : true;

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
    const value = $util.all([secret.value, separation]).apply(([keys]) => {
      if (
        staging &&
        stagingSecretFormats[environmentName]?.test(keys) === false
      ) {
        throw new Error(
          `${sstSecretNames[environmentName]} has an invalid value for staging.`
        );
      }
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
