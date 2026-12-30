import { usageLimitSecretNames } from "@quieter/env/sst-secrets";

import type { createMailResources } from "./mail";
import { mailReceiptRuleSetName } from "./mail";
import type { DeploymentContext } from "./runtime";
import { requireSecretResource } from "./secrets";
import { appOrigin, deploymentEnvironment, getEnvironmentValue } from "./stage";
import type { SecretResources } from "./types";

export const createUsageLimits = (
  context: DeploymentContext,
  secretResources: SecretResources,
  mail: Pick<
    Awaited<ReturnType<typeof createMailResources>>,
    | "mailBucket"
    | "mailReceiptRole"
    | "mailReceiptTopic"
    | "receiptRulePermissions"
  >
) =>
  new sst.aws.CronV2("UsageLimits", {
    function: {
      environment: {
        ...context.billingEnvironment,
        BETTER_AUTH_URL: appOrigin,
        MAIL_BUCKET: mail.mailBucket.name,
        MAIL_RECEIPT_ROLE_ARN: mail.mailReceiptRole.arn,
        MAIL_RECEIPT_RULE_SET_NAME: mailReceiptRuleSetName,
        MAIL_RECEIPT_TOPIC_ARN: mail.mailReceiptTopic.arn,
        NODE_ENV: "production",
        QUIETER_AUTH_MAIL_SENDER: getEnvironmentValue(
          "QUIETER_AUTH_MAIL_SENDER",
          "auth@quieter.email"
        ),
        QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
        QUIETER_MAIL_API_URL: `${appOrigin}/api/send`,
        SENTRY_ENVIRONMENT: context.sentryEnvironment.SENTRY_ENVIRONMENT,
      },
      handler: "packages/aws/src/usage-limits.handler",
      link: usageLimitSecretNames(deploymentEnvironment).map((name) =>
        requireSecretResource(secretResources, name)
      ),
      permissions: mail.receiptRulePermissions,
      // Stays below the schedule so that runs never overlap.
      timeout: "10 minutes",
    },
    schedule: "rate(15 minutes)",
  });
