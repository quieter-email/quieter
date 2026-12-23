import { mailIdentityArns, mailReceiptRuleSetName } from "./mail";
import type { DeploymentContext } from "./runtime";
import { getMailDatabaseResources } from "./secrets";
import { deploymentEnvironment } from "./stage";
import type { SecretResources } from "./types";

export const createMailDomainCleanup = async (
  context: DeploymentContext,
  secretResources: SecretResources
) => {
  const caller = await aws.getCallerIdentity({});
  const { region } = await aws.getRegion({});
  return new sst.aws.CronV2("MailDomainCleanup", {
    function: {
      environment: {
        MAIL_RECEIPT_RULE_SET_NAME: mailReceiptRuleSetName,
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
        {
          actions: ["ses:DeleteReceiptRule"],
          conditions: [
            {
              test: "StringEquals",
              values: [region],
              variable: "aws:RequestedRegion",
            },
          ],
          resources: ["*"],
        },
      ],
      timeout: "60 seconds",
    },
    schedule: "rate(5 minutes)",
  });
};
