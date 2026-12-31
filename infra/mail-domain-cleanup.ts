import { mailIdentityArns, mailReceiptRuleSetName } from "./mail";
import type { createMailResources } from "./mail";
import type { DeploymentContext } from "./runtime";
import { getMailDatabaseResources } from "./secrets";
import { deploymentEnvironment } from "./stage";
import type { SecretResources } from "./types";

export const createMailDomainCleanup = async (
  context: DeploymentContext,
  secretResources: SecretResources,
  mail: Pick<
    Awaited<ReturnType<typeof createMailResources>>,
    | "mailBucket"
    | "mailReceiptRole"
    | "mailReceiptTopic"
    | "receiptRulePermissions"
  >
) => {
  const caller = await aws.getCallerIdentity({});
  const { region } = await aws.getRegion({});
  return new sst.aws.CronV2("MailDomainCleanup", {
    function: {
      environment: {
        MAIL_BUCKET: mail.mailBucket.name,
        MAIL_RECEIPT_ROLE_ARN: mail.mailReceiptRole.arn,
        MAIL_RECEIPT_RULE_SET_NAME: mailReceiptRuleSetName,
        MAIL_RECEIPT_TOPIC_ARN: mail.mailReceiptTopic.arn,
        QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
        SENTRY_ENVIRONMENT: context.sentryEnvironment.SENTRY_ENVIRONMENT,
      },
      handler: "packages/aws/src/mail-domain-cleanup.handler",
      link: getMailDatabaseResources(secretResources),
      permissions: [
        {
          actions: ["ses:DeleteEmailIdentity"],
          resources: mailIdentityArns(region, caller.accountId),
        },
        ...mail.receiptRulePermissions,
      ],
      timeout: "2 minutes",
    },
    schedule: "rate(5 minutes)",
  });
};
