export const activeSstSecretNames = {
  AGENT_WEBHOOK_ENCRYPTION_KEY: "AgentWebhookEncryptionKey",
  APP_SITE_PASSWORD: "AppSitePassword",
  BETTER_AUTH_SECRET: "BetterAuthSecret",
  CLICKUP_CLIENT_ID: "ClickupClientId",
  CLICKUP_CLIENT_SECRET: "ClickupClientSecret",
  CLOUDFLARE_ACCOUNT_ID: "CloudflareAccountId",
  CONNECTOR_TOKEN_ENCRYPTION_KEY: "ConnectorTokenEncryptionKey",
  DATABASE_URL: "DatabaseUrl",
  GMAIL_BODY_ENCRYPTION_KEY: "GmailBodyEncryptionKey",
  GMAIL_CREDENTIAL_ROTATION_TOKEN: "GmailCredentialRotationToken",
  GMAIL_LIVE_SYNC_TOKEN_SECRET: "GmailLiveSyncTokenSecret",
  GMAIL_TOKEN_ENCRYPTION_KEY: "GmailTokenEncryptionKey",
  GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT: "GmailTokenEncryptionKeyCurrent",
  GOOGLE_AUTH_CLIENT_ID: "GoogleAuthClientId",
  GOOGLE_AUTH_CLIENT_SECRET: "GoogleAuthClientSecret",
  GOOGLE_GMAIL_CLIENT_ID: "GoogleGmailClientId",
  GOOGLE_GMAIL_CLIENT_SECRET: "GoogleGmailClientSecret",
  IMAP_CREDENTIAL_SECRET: "ImapCredentialSecret",
  IMAP_GATEWAY_TOKEN: "ImapGatewayToken",
  LINEAR_CLIENT_ID: "LinearClientId",
  LINEAR_CLIENT_SECRET: "LinearClientSecret",
  MAIL_INGEST_TOKEN: "MailIngestToken",
  MICROSOFT_CLIENT_ID: "MicrosoftClientId",
  MICROSOFT_CLIENT_SECRET: "MicrosoftClientSecret",
  NOTION_CLIENT_ID: "NotionClientId",
  NOTION_CLIENT_SECRET: "NotionClientSecret",
  OPENROUTER_API_KEY: "OpenrouterApiKey",
  OPENROUTER_STRICT_API_KEY: "OpenrouterStrictApiKey",
  POLAR_ACCESS_TOKEN: "PolarAccessToken",
  POLAR_WEBHOOK_SECRET: "PolarWebhookSecret",
  QUIETER_BACKGROUND_MODEL: "QuieterBackgroundModel",
  QUIETER_CHAT_MODEL: "QuieterChatModel",
  QUIETER_GMAIL_LIVE_SECRET: "QuieterGmailLiveSecret",
  QUIETER_MAIL_API_KEY: "QuieterMailApiKey",
  QUIETER_STAGING_DATABASE_HOST: "QuieterStagingDatabaseHost",
  R2_ACCESS_KEY_ID: "R2AccessKeyId",
  R2_SECRET_ACCESS_KEY: "R2SecretAccessKey",
  SENTRY_DSN: "SentryDsn",
  TODOIST_CLIENT_ID: "TodoistClientId",
  TODOIST_CLIENT_SECRET: "TodoistClientSecret",
} as const;

export const selfHostSecretNames = {
  ...activeSstSecretNames,
  QUIETER_SELF_HOST_OWNER_EMAIL: "QuieterSelfHostOwnerEmail",
} as const;

/** Limits which accounts and destinations each hosted environment may use. */
export const deploymentGuardSecretNames = {
  production: [],
  staging: ["QUIETER_STAGING_DATABASE_HOST"],
} as const satisfies Record<
  "production" | "staging",
  readonly (keyof typeof activeSstSecretNames)[]
>;

type MailEnvironment = "local" | "staging" | "production";

const mailDatabaseSecrets = ["DATABASE_URL", "SENTRY_DSN"] as const;

export const mailDatabaseSecretNames = (environment: MailEnvironment) =>
  environment === "staging"
    ? ([...mailDatabaseSecrets, "QUIETER_STAGING_DATABASE_HOST"] as const)
    : mailDatabaseSecrets;

export const usageLimitSecretNames = (environment: MailEnvironment) =>
  [
    ...mailDatabaseSecretNames(environment),
    "POLAR_ACCESS_TOKEN",
    "QUIETER_MAIL_API_KEY",
  ] as const;

export const mailProcessingSecretNames = (environment: MailEnvironment) =>
  [
    ...mailDatabaseSecrets,
    "GMAIL_LIVE_SYNC_TOKEN_SECRET",
    "GMAIL_TOKEN_ENCRYPTION_KEY",
    "GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT",
    "OPENROUTER_API_KEY",
    "OPENROUTER_STRICT_API_KEY",
    "POLAR_ACCESS_TOKEN",
    "QUIETER_BACKGROUND_MODEL",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    ...(environment === "staging"
      ? (["QUIETER_GMAIL_LIVE_SECRET"] as const)
      : []),
    ...(environment === "local" ? [] : deploymentGuardSecretNames[environment]),
  ] as const;

// Keep the original SST resources for rollback without linking them to runtimes.
export const sstSecretNames = {
  ...activeSstSecretNames,
  GOOGLE_CALENDAR_CLIENT_ID: "GoogleCalendarClientId",
  GOOGLE_CALENDAR_CLIENT_SECRET: "GoogleCalendarClientSecret",
  QUIETER_PERSONAL_BUILD_ID: "QuieterPersonalBuildId",
  QUIETER_PERSONAL_GMAIL_SUBJECT: "QuieterPersonalGmailSubject",
  QUIETER_STAGING_CONNECTOR_ACCOUNTS: "QuieterStagingConnectorAccounts",
  QUIETER_STAGING_GMAIL_SUBJECTS: "QuieterStagingGmailSubjects",
  QUIETER_STAGING_RECIPIENTS: "QuieterStagingRecipients",
  QUIETER_STAGING_WEBHOOK_SHA256: "QuieterStagingWebhookSha256",
} as const;

export type SstSecretName = keyof typeof sstSecretNames;
