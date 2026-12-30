import { prepareAgentInboxDomain } from "./agent-inbox-domain";
import { createAppDatabase } from "./database";
import { createGmailResources } from "./gmail";
import { createHostedImap } from "./imap";
import { createMailResources, mailReceiptRuleSetName } from "./mail";
import { createMailDispatchWorker } from "./mail-dispatch";
import { createMailDomainCleanup } from "./mail-domain-cleanup";
import { createMailMaintenanceResources } from "./mail-maintenance";
import { createMailUpdateResources } from "./mail-updates";
import { createDeploymentContext } from "./runtime";
import { requireSecretResource } from "./secrets";
import type { SecretBindings, SecretResources } from "./types";
import { createUsageLimits } from "./usage-limits";
import { createWeb } from "./web";

export const createInfrastructure = async (input: {
  secretBindings: SecretBindings;
  secretResources: SecretResources;
}) => {
  const { secretBindings, secretResources } = input;
  const appDatabase = createAppDatabase(
    requireSecretResource(secretResources, "DATABASE_URL"),
    secretResources.QUIETER_STAGING_DATABASE_HOST
  );

  const context = createDeploymentContext(secretResources);
  const agentInboxZoneId = await prepareAgentInboxDomain(
    context.env.QUIETER_AGENT_INBOX_ROLLOUT,
    mailReceiptRuleSetName
  );
  const updates = createMailUpdateResources(
    secretBindings,
    secretResources,
    appDatabase,
    context.releaseEnvironment.MAIL_DISPATCH_URL
  );
  const gmail = createGmailResources(
    context,
    secretBindings,
    secretResources,
    appDatabase,
    updates
  );
  const mailMaintenance = createMailMaintenanceResources(
    context,
    secretBindings,
    appDatabase,
    updates.url,
    gmail
  );
  if (
    context.env.QUIETER_GMAIL_EVENTS_ENABLED === true &&
    (!context.gmailPubSubEnabled ||
      context.env.QUIETER_MAIL_DISPATCH_ENABLED !== true)
  ) {
    throw new Error(
      "Gmail event cutover requires Gmail Pub/Sub and the mail dispatch Worker."
    );
  }
  if (
    context.env.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED === true &&
    context.env.QUIETER_MAIL_DISPATCH_ENABLED !== true
  ) {
    throw new Error(
      "Mail maintenance event cutover requires the mail dispatch Worker."
    );
  }
  const mailDispatchWorker =
    context.env.QUIETER_MAIL_DISPATCH_ENABLED === true
      ? createMailDispatchWorker({
          appDatabase,
          gmailProcessor: gmail.processingWorker,
          maintenanceScript: mailMaintenance.worker.nodes.worker.scriptName,
          requireTls13:
            context.env.QUIETER_MAIL_DISPATCH_REQUIRE_TLS_13 === true,
          secretBindings,
          secretResources,
          updates,
        })
      : undefined;
  const mail = await createMailResources(
    context,
    secretResources,
    updates.url,
    agentInboxZoneId
  );
  await createMailDomainCleanup(context, secretResources);
  createUsageLimits(context, secretResources, mail);
  const web = createWeb(
    appDatabase,
    {
      GMAIL_BODY_STORAGE_ENABLED: String(
        context.env.GMAIL_BODY_STORAGE_ENABLED ?? false
      ),
      GMAIL_LIVE_SYNC_URL: gmail.gmailLiveSyncUrl,
      IMAP_ACCESS_PAUSED: String(context.env.IMAP_ACCESS_PAUSED ?? false),
      IMAP_HOST: context.env.IMAP_HOST ?? "",
      MAIL_BUCKET: mail.mailBucket.name,
      MAIL_RECEIPT_ROLE_ARN: mail.mailReceiptRole.arn,
      MAIL_RECEIPT_RULE_SET_NAME: mailReceiptRuleSetName,
      MAIL_RECEIPT_TOPIC_ARN: mail.mailReceiptTopic.arn,
      MAIL_UPDATES_URL: updates.url,
      ...context.billingEnvironment,
      ...context.gmailLiveEnvironment,
      ...context.releaseEnvironment,
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED: context.mailAutomationAiEnabled,
      QUIETER_GMAIL_EVENTS_ENABLED: String(
        context.env.QUIETER_GMAIL_EVENTS_ENABLED === true
      ),
      QUIETER_GMAIL_MAILBOX_LANES: String(context.gmailPubSubEnabled),
      QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED: String(
        context.env.QUIETER_MAIL_MAINTENANCE_EVENTS_ENABLED === true
      ),
      R2_ACCOUNT_ID: context.env.R2_ACCOUNT_ID ?? "",
      R2_BUCKET: context.env.R2_BUCKET ?? "",
      R2_ENDPOINT: context.env.R2_ENDPOINT ?? "",
      SES_CONFIGURATION_SET_NAME:
        mail.mailOutboundConfigurationSet.configurationSetName,
    },
    [mail.mailBucket, mail.webAwsPermissions],
    {
      mailSendResources: mail.mailSendResources,
      secretBindings,
      sentrySecret: requireSecretResource(secretResources, "SENTRY_DSN"),
      signingSecret: requireSecretResource(
        secretResources,
        "GMAIL_LIVE_SYNC_TOKEN_SECRET"
      ),
    }
  );

  const imapHostname = createHostedImap({
    backendOrigin: web.url,
    hostname: context.env.IMAP_HOST,
    secretResources,
  });

  return {
    actionDeploymentTargets: {
      lambdas: {
        mailInbound: mail.mailIngress.arn,
        mailReceipt: mail.mailReceiptProcessor.apply(
          (subscriber) => subscriber.nodes.function.arn
        ),
      },
      workers: {
        ...gmail.actionWorkers,
        mailMaintenance: mailMaintenance.worker.nodes.worker.scriptName,
        mcp: web.mcpWorker,
      },
    },
    gmailLiveSyncTokenSecretName: requireSecretResource(
      secretResources,
      "GMAIL_LIVE_SYNC_TOKEN_SECRET"
    ).name,
    gmailLiveSyncUrl: gmail.gmailLiveSyncUrl,
    gmailProcessingQueues: gmail.gmailProcessingQueues,
    gmailPubSubIngressUrl: gmail.gmailPubSubIngressUrl,
    gmailPubSubPushAudience:
      context.gmailPubSubEnvironment.GMAIL_PUBSUB_PUSH_AUDIENCE || null,
    ...(imapHostname === null ? {} : { imapHostname }),
    mailApiWorker: web.mailApiWorker,
    mailBucket: mail.mailBucket.name,
    mailDispatchWorker,
    mailIngestTokenSecretName: mail.mailIngressToken.name,
    mailIngressUrl: mail.mailIngress.url,
    mailOutboundConfigurationSetName:
      mail.mailOutboundConfigurationSet.configurationSetName,
    mailOutboundFeedbackDeadLetterQueueUrl:
      mail.mailOutboundFeedbackDeadLetterQueue.url,
    mailOutboundFeedbackTopicArn: mail.mailOutboundFeedbackTopic.arn,
    mailReceiptRoleArn: mail.mailReceiptRole.arn,
    mailReceiptRuleSetName,
    mailReceiptTopicArn: mail.mailReceiptTopic.arn,
    ...(web.nativeWebWorkerId === undefined
      ? {}
      : { nativeWebWorkerId: web.nativeWebWorkerId }),
    publicSiteWorker: web.publicSiteWorker,
    stage: $app.stage,
    webUrl: web.url,
  };
};
