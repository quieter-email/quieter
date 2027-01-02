import type { SelfHostDeployment } from "@quieter/env/self-host";
import { selfHostBillingEnvironment } from "@quieter/env/self-host";

import { provisionMailResources } from "./mail";
import { createMailDomainCleanup } from "./mail-domain-cleanup";
import { requireSecretResource } from "./secrets";
import type { SecretResources } from "./types";

export const createSelfHostMailAws = async (input: {
  config: SelfHostDeployment;
  secretResources: SecretResources;
}) => {
  const { config, secretResources } = input;
  const { managed, prefix } = config;
  if (
    !managed ||
    $app.stage !== prefix ||
    !/^operator-[1-9]\d{0,17}$/u.test(prefix)
  ) {
    throw new Error("Missing self-hosted managed mail stage.");
  }
  const { accountId } = await aws.getCallerIdentity({});
  const { region } = await aws.getRegion({});
  if (accountId !== managed.accountId || region !== managed.region) {
    throw new Error(
      "AWS account or region does not match the operator mail settings."
    );
  }

  const liveSyncUrl = `wss://${managed.liveDomain}/mail/live`;
  const mailDispatchUrl = `https://${managed.dispatchDomain}/mail/dispatch/event`;
  const r2Endpoint = `https://${config.accountId}.r2.cloudflarestorage.com`;
  const databaseEnvironment = {
    ...selfHostBillingEnvironment(config),
    NODE_ENV: "production",
    QUIETER_SEARCH_ENGINE: config.searchEngine,
    QUIETER_SELF_HOSTED: "true",
    QUIETER_SELF_HOST_DATABASE_HOST: config.databaseHost,
    QUIETER_SELF_HOST_DATABASE_NAME: config.databaseName,
    QUIETER_SELF_HOST_DATABASE_USER: config.runtimeUsername,
    QUIETER_SELF_HOST_INSTALLATION: prefix,
    QUIETER_SELF_HOST_MAIL_API_ORIGIN: `https://${managed.apiDomain}`,
    QUIETER_SELF_HOST_MANAGED: "true",
    QUIETER_SELF_HOST_RUNTIME_ROLE: config.runtimeRole,
  };
  const database = requireSecretResource(secretResources, "DATABASE_URL");
  const outboundConfigurationSetName = `${prefix}-outbound`;
  const identityArns = [`arn:aws:ses:${region}:${accountId}:identity/*`];
  const mail = provisionMailResources({
    accountId,
    agentInboxZoneId: null,
    alarmNamePrefix: prefix,
    bucketPolicyPaths: ["ses/landing/*"],
    databaseEnvironment,
    databaseLinks: [database],
    deploymentEnvironment: "production",
    feedbackProcessorName: "MailOutboundFeedbackProcessor",
    feedbackTopicName: "MailOutboundFeedbackTopic",
    identityArns,
    liveSyncUrl,
    mailIngressToken: requireSecretResource(
      secretResources,
      "MAIL_INGEST_TOKEN"
    ),
    mailSendResources: [
      ...identityArns,
      `arn:aws:ses:${region}:${accountId}:configuration-set/${outboundConfigurationSetName}`,
    ],
    mode: "operator",
    outboundConfigurationSetName,
    processingBaseEnvironment: {
      ...databaseEnvironment,
      BETTER_AUTH_URL: config.origin,
      MAIL_DISPATCH_URL: mailDispatchUrl,
      QUIETER_AGENT_INBOXES_ENABLED: "false",
      QUIETER_DEPLOYMENT_ENV: "production",
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED: "false",
      QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED: "true",
    },
    processingLinks: [
      database,
      ...(config.business
        ? [requireSecretResource(secretResources, "POLAR_ACCESS_TOKEN")]
        : []),
      requireSecretResource(secretResources, "GMAIL_LIVE_SYNC_TOKEN_SECRET"),
      requireSecretResource(secretResources, "R2_ACCESS_KEY_ID"),
      requireSecretResource(secretResources, "R2_SECRET_ACCESS_KEY"),
    ],
    r2AccountId: config.accountId,
    r2Bucket: managed.bucket,
    r2Endpoint,
    receiptRoleName: `${prefix}-MailReceiptRole`,
    receiptRuleActions: [
      "ses:CreateReceiptRule",
      "ses:DeleteReceiptRule",
      "ses:DescribeActiveReceiptRuleSet",
      "ses:DescribeReceiptRuleSet",
    ],
    receiptRuleSetName: `${prefix}-mail`,
    region,
    sentryEnvironment: prefix,
  });
  createMailDomainCleanup(mail);

  const mailEnvironment = {
    AWS_DEFAULT_REGION: managed.region,
    AWS_REGION: managed.region,
    MAIL_BUCKET: mail.mailBucket.name,
    MAIL_DISPATCH_URL: mailDispatchUrl,
    MAIL_RECEIPT_ROLE_ARN: mail.mailReceiptRole.arn,
    MAIL_RECEIPT_RULE_SET_NAME: mail.mailReceiptRuleSetName,
    MAIL_RECEIPT_TOPIC_ARN: mail.mailReceiptTopic.arn,
    MAIL_UPDATES_URL: liveSyncUrl,
    R2_ACCOUNT_ID: config.accountId,
    R2_BUCKET: managed.bucket,
    R2_ENDPOINT: r2Endpoint,
    SES_CONFIGURATION_SET_NAME:
      mail.mailOutboundConfigurationSet.configurationSetName,
  };

  return { ...mail, mailEnvironment };
};
