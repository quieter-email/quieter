import type { MailResources } from "./mail";

export const createMailDomainCleanup = (mail: MailResources) =>
  new sst.aws.CronV2("MailDomainCleanup", {
    function: {
      environment: {
        ...mail.cleanupEnvironment,
        MAIL_BUCKET: mail.mailBucket.name,
        MAIL_RECEIPT_ROLE_ARN: mail.mailReceiptRole.arn,
        MAIL_RECEIPT_RULE_SET_NAME: mail.mailReceiptRuleSetName,
        MAIL_RECEIPT_TOPIC_ARN: mail.mailReceiptTopic.arn,
      },
      handler: "packages/aws/src/mail-domain-cleanup.handler",
      link: mail.cleanupLinks,
      permissions: [
        {
          actions: [
            "ses:DeleteEmailIdentity",
            ...(mail.operator
              ? ["ses:GetEmailIdentity", "ses:ListTagsForResource"]
              : []),
          ],
          resources: mail.mailIdentityArns,
        },
        ...mail.receiptRulePermissions,
      ],
      timeout: "2 minutes",
    },
    schedule: "rate(5 minutes)",
  });
