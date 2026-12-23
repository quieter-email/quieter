import { stagingDomain } from "@quieter/env/sst";

import { createAgentInboxDomain } from "./agent-inbox-domain";
import type { DeploymentContext } from "./runtime";
import {
  getDeploymentGuardResources,
  getMailDatabaseResources,
  requireSecretResource,
} from "./secrets";
import { deploymentEnvironment, staging } from "./stage";
import type { SecretResources } from "./types";

const mailObjectKeyPrefix = "ses/landing/";
const legacyMailObjectKeyPrefix = "mail/inbound/";
export const mailReceiptRuleSetName = staging
  ? "quieter-staging-mail"
  : "quieter-mail";

// Staging shares the production AWS account, so its access is limited to its own domains.
export const mailIdentityArns = (region: string, accountId: string) =>
  (staging ? [stagingDomain, `*.${stagingDomain}`] : ["*"]).map(
    (identity) => `arn:aws:ses:${region}:${accountId}:identity/${identity}`
  );

export const createMailResources = async (
  context: DeploymentContext,
  secretResources: SecretResources,
  liveSyncUrl: $util.Input<string>,
  agentInboxZoneId: string | null
) => {
  const callerIdentity = await aws.getCallerIdentity({});
  const region = await aws.getRegion({});
  // An AWS region has one active receipt rule set. Activating the staging set in
  // the production region would stop production mail.
  if (staging && region.region !== "eu-west-1") {
    throw new Error("Staging mail must be deployed to eu-west-1.");
  }
  const identityArns = mailIdentityArns(
    region.region,
    callerIdentity.accountId
  );
  const outboundConfigurationSetName = `quieter-${$app.stage}-outbound`;
  const mailReceiptRuleSourceArn = `arn:aws:ses:${region.region}:${callerIdentity.accountId}:receipt-rule-set/${mailReceiptRuleSetName}:receipt-rule/*`;
  const mailBucket = new sst.aws.Bucket("MailBucket", {
    policy: [
      {
        actions: ["s3:PutObject"],
        conditions: [
          {
            test: "StringEquals",
            values: [callerIdentity.accountId],
            variable: "aws:SourceAccount",
          },
          {
            test: "ArnLike",
            values: [mailReceiptRuleSourceArn],
            variable: "aws:SourceArn",
          },
        ],
        paths: [`${legacyMailObjectKeyPrefix}*`, `${mailObjectKeyPrefix}*`],
        principals: [
          {
            identifiers: ["ses.amazonaws.com"],
            type: "service",
          },
        ],
      },
    ],
  });
  // Keep the existing Pulumi resource type to avoid changing the deployed resource identity.
  // oxlint-disable-next-line eslint/no-deprecated
  const mailBucketLifecycle = new aws.s3.BucketLifecycleConfigurationV2(
    "MailBucketLifecycle",
    {
      bucket: mailBucket.name,
      rules: [
        {
          expiration: {
            days: 45,
          },
          filter: {
            prefix: mailObjectKeyPrefix,
          },
          id: "expire-ses-landing-objects",
          status: "Enabled",
        },
      ],
    }
  );

  const mailReceiptTopic = new sst.aws.SnsTopic("MailReceiptTopic");
  const mailReceiptRole = new aws.iam.Role("MailReceiptRole", {
    // IAM names are shared across regions. The prefix lets the deploy role be limited to staging.
    ...(staging ? { name: "quieter-staging-MailReceiptRole" } : {}),
    assumeRolePolicy: $jsonStringify({
      Statement: [
        {
          Action: "sts:AssumeRole",
          Condition: {
            ArnLike: {
              "aws:SourceArn": mailReceiptRuleSourceArn,
            },
            StringEquals: {
              "aws:SourceAccount": callerIdentity.accountId,
            },
          },
          Effect: "Allow",
          Principal: {
            Service: "ses.amazonaws.com",
          },
        },
      ],
      Version: "2012-10-17",
    }),
  });
  const mailReceiptRolePolicy = new aws.iam.RolePolicy(
    "MailReceiptRolePolicy",
    {
      policy: $jsonStringify({
        Statement: [
          {
            Action: ["s3:PutObject"],
            Effect: "Allow",
            Resource: [
              mailBucket.arn.apply(
                (arn) => `${arn}/${legacyMailObjectKeyPrefix}*`
              ),
              mailBucket.arn.apply((arn) => `${arn}/${mailObjectKeyPrefix}*`),
            ],
          },
          {
            Action: ["sns:Publish"],
            Effect: "Allow",
            Resource: [mailReceiptTopic.arn],
          },
        ],
        Version: "2012-10-17",
      }),
      role: mailReceiptRole.id,
    }
  );

  void mailBucketLifecycle;

  const mailOutboundConfigurationSet = new aws.sesv2.ConfigurationSet(
    "MailOutboundConfigurationSet",
    {
      configurationSetName: outboundConfigurationSetName,
      reputationOptions: {
        reputationMetricsEnabled: true,
      },
      sendingOptions: {
        sendingEnabled: true,
      },
      suppressionOptions: {
        suppressedReasons: ["BOUNCE", "COMPLAINT"],
      },
    }
  );
  if (agentInboxZoneId !== null) {
    createAgentInboxDomain({
      bucketName: mailBucket.name,
      configurationSetName: mailOutboundConfigurationSet.configurationSetName,
      objectKeyPrefix: mailObjectKeyPrefix,
      receiptPolicy: mailReceiptRolePolicy,
      region: region.region,
      roleArn: mailReceiptRole.arn,
      ruleSetName: mailReceiptRuleSetName,
      topicArn: mailReceiptTopic.arn,
      zoneId: agentInboxZoneId,
    });
  }
  const mailOutboundFeedbackTopic = new sst.aws.SnsTopic(
    staging ? "Feedback" : "MailOutboundFeedbackTopic"
  );
  const mailOutboundFeedbackTopicPolicy = new aws.sns.TopicPolicy(
    "MailOutboundFeedbackTopicPolicy",
    {
      arn: mailOutboundFeedbackTopic.arn,
      policy: $jsonStringify({
        Statement: [
          {
            Action: "sns:Publish",
            Condition: {
              StringEquals: {
                "aws:SourceAccount": callerIdentity.accountId,
              },
            },
            Effect: "Allow",
            Principal: {
              Service: "ses.amazonaws.com",
            },
            Resource: mailOutboundFeedbackTopic.arn,
            Sid: "AllowSesFeedbackPublishing",
          },
        ],
        Version: "2012-10-17",
      }),
    }
  );
  const mailOutboundFeedbackDeadLetterQueue = new sst.aws.Queue(
    "MailOutboundFeedbackDeadLetterQueue",
    {
      transform: {
        queue: {
          messageRetentionSeconds: 60 * 60 * 24 * 14,
        },
      },
    }
  );
  const mailOutboundFeedbackDeadLetterAlarm = new aws.cloudwatch.MetricAlarm(
    "MailOutboundFeedbackDeadLetterAlarm",
    {
      ...(staging
        ? { name: "quieter-staging-MailOutboundFeedbackDeadLetterAlarm" }
        : {}),
      alarmDescription:
        "Outbound mail feedback could not be processed after retries.",
      comparisonOperator: "GreaterThanThreshold",
      dimensions: {
        QueueName: mailOutboundFeedbackDeadLetterQueue.nodes.queue.name,
      },
      evaluationPeriods: 1,
      metricName: "ApproximateNumberOfMessagesVisible",
      namespace: "AWS/SQS",
      period: 300,
      statistic: "Maximum",
      threshold: 0,
      treatMissingData: "notBreaching",
    }
  );
  const mailOutboundFeedbackEventDestination =
    new aws.sesv2.ConfigurationSetEventDestination(
      "MailOutboundFeedbackEventDestination",
      {
        configurationSetName: mailOutboundConfigurationSet.configurationSetName,
        eventDestination: {
          enabled: true,
          matchingEventTypes: [
            "BOUNCE",
            "COMPLAINT",
            "DELIVERY",
            "DELIVERY_DELAY",
            "REJECT",
            "SEND",
          ],
          snsDestination: {
            topicArn: mailOutboundFeedbackTopic.arn,
          },
        },
        eventDestinationName: "outbound-feedback",
      },
      { dependsOn: [mailOutboundFeedbackTopicPolicy] }
    );
  mailOutboundFeedbackTopic.subscribe(
    staging ? "Handler" : "MailOutboundFeedbackProcessor",
    {
      environment: {
        QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
        SENTRY_ENVIRONMENT: context.sentryEnvironment.SENTRY_ENVIRONMENT,
        SES_FEEDBACK_TOPIC_ARN: mailOutboundFeedbackTopic.arn,
      },
      handler: "packages/aws/src/outbound-feedback.handler",
      link: [
        mailOutboundFeedbackDeadLetterQueue,
        ...getMailDatabaseResources(secretResources),
      ],
      retries: 2,
      timeout: "60 seconds",
      transform: {
        eventInvokeConfig(args) {
          args.destinationConfig = {
            onFailure: {
              destination: mailOutboundFeedbackDeadLetterQueue.arn,
            },
          };
        },
      },
    }
  );

  void mailOutboundFeedbackEventDestination;
  void mailOutboundFeedbackDeadLetterAlarm;

  const mailReceiptDeadLetterQueue = new sst.aws.Queue(
    "MailReceiptDeadLetterQueue",
    { transform: { queue: { messageRetentionSeconds: 14 * 24 * 60 * 60 } } }
  );
  const mailReceiptQueue = new sst.aws.Queue("MailReceiptQueue", {
    dlq: { queue: mailReceiptDeadLetterQueue.arn, retry: 5 },
    transform: { queue: { messageRetentionSeconds: 4 * 24 * 60 * 60 } },
    visibilityTimeout: "6 minutes",
  });
  const receiptQueuePolicies = [
    mailReceiptQueue,
    mailReceiptDeadLetterQueue,
  ].map(
    (queue, index) =>
      new aws.sqs.QueuePolicy(
        index === 0
          ? "MailReceiptQueuePolicy"
          : "MailReceiptDeadLetterQueuePolicy",
        {
          policy: $jsonStringify({
            Statement: [
              {
                Action: "sqs:SendMessage",
                Condition: {
                  ArnEquals: { "aws:SourceArn": mailReceiptTopic.arn },
                  StringEquals: {
                    "aws:SourceAccount": callerIdentity.accountId,
                  },
                },
                Effect: "Allow",
                Principal: { Service: "sns.amazonaws.com" },
                Resource: queue.arn,
              },
            ],
            Version: "2012-10-17",
          }),
          queueUrl: queue.url,
        }
      )
  );
  void new aws.sns.TopicSubscription(
    "MailReceiptQueueSubscription",
    {
      endpoint: mailReceiptQueue.arn,
      protocol: "sqs",
      rawMessageDelivery: true,
      redrivePolicy: $jsonStringify({
        deadLetterTargetArn: mailReceiptDeadLetterQueue.arn,
      }),
      topic: mailReceiptTopic.arn,
    },
    { dependsOn: receiptQueuePolicies }
  );
  void new aws.cloudwatch.MetricAlarm("MailReceiptDeadLetterAlarm", {
    ...(staging ? { name: "quieter-staging-MailReceiptDeadLetterAlarm" } : {}),
    alarmDescription:
      "Accepted mail could not be delivered or processed after retries.",
    comparisonOperator: "GreaterThanThreshold",
    dimensions: { QueueName: mailReceiptDeadLetterQueue.nodes.queue.name },
    evaluationPeriods: 1,
    metricName: "ApproximateNumberOfMessagesVisible",
    namespace: "AWS/SQS",
    period: 300,
    statistic: "Maximum",
    threshold: 0,
    treatMissingData: "notBreaching",
  });
  void new aws.cloudwatch.MetricAlarm("MailReceiptBacklogAlarm", {
    ...(staging ? { name: "quieter-staging-MailReceiptBacklogAlarm" } : {}),
    alarmDescription:
      "Accepted mail has been waiting more than 30 minutes for processing.",
    comparisonOperator: "GreaterThanThreshold",
    dimensions: { QueueName: mailReceiptQueue.nodes.queue.name },
    evaluationPeriods: 1,
    metricName: "ApproximateAgeOfOldestMessage",
    namespace: "AWS/SQS",
    period: 300,
    statistic: "Maximum",
    threshold: 30 * 60,
    treatMissingData: "notBreaching",
  });
  const mailReceiptProcessor = mailReceiptQueue.subscribe(
    {
      environment: {
        DATABASE_URL: context.databaseUrl,
        MAIL_UPDATES_URL: liveSyncUrl,
        ...context.billingEnvironment,
        ...context.releaseEnvironment,
        QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
        QUIETER_GMAIL_AI_AUTOMATION_ENABLED: context.mailAutomationAiEnabled,
        ...context.r2Environment,
        ...context.sentryEnvironment,
      },
      handler: "packages/aws/src/receipt.handler",
      link: [
        mailBucket,
        requireSecretResource(secretResources, "GMAIL_LIVE_SYNC_TOKEN_SECRET"),
        ...(
          [
            "GMAIL_TOKEN_ENCRYPTION_KEY",
            "GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT",
            "OPENROUTER_API_KEY",
            "OPENROUTER_STRICT_API_KEY",
            "POLAR_ACCESS_TOKEN",
            "QUIETER_BACKGROUND_MODEL",
          ] as const
        ).map((name) => requireSecretResource(secretResources, name)),
        ...getDeploymentGuardResources(secretResources),
      ],
      timeout: "60 seconds",
    },
    { batch: { partialResponses: true, size: 1 } }
  );

  const mailIngressToken = requireSecretResource(
    secretResources,
    "MAIL_INGEST_TOKEN"
  );
  const mailIngress = new sst.aws.Function("MailIngress", {
    environment: {
      DATABASE_URL: context.databaseUrl,
      MAIL_UPDATES_URL: liveSyncUrl,
      ...context.billingEnvironment,
      ...context.releaseEnvironment,
      QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED: context.mailAutomationAiEnabled,
      ...context.r2Environment,
      ...context.sentryEnvironment,
    },
    handler: "packages/aws/src/inbound.handler",
    link: [
      mailBucket,
      mailIngressToken,
      requireSecretResource(secretResources, "GMAIL_LIVE_SYNC_TOKEN_SECRET"),
      ...(
        [
          "GMAIL_TOKEN_ENCRYPTION_KEY",
          "GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT",
          "OPENROUTER_API_KEY",
          "OPENROUTER_STRICT_API_KEY",
          "POLAR_ACCESS_TOKEN",
          "QUIETER_BACKGROUND_MODEL",
        ] as const
      ).map((name) => requireSecretResource(secretResources, name)),
      ...getDeploymentGuardResources(secretResources),
    ],
    timeout: "60 seconds",
    url: true,
  });
  const mailSendResources = staging
    ? [
        ...identityArns,
        `arn:aws:ses:${region.region}:${callerIdentity.accountId}:configuration-set/${outboundConfigurationSetName}`,
      ]
    : ["*"];
  const webAwsPermissions = new sst.Linkable("WebAwsPermissions", {
    include: [
      {
        actions: ["ses:SendEmail", "ses:SendRawEmail"],
        resources: mailSendResources,
        type: "aws.permission",
      },
      {
        actions: [
          "ses:CreateEmailIdentity",
          "ses:DeleteEmailIdentity",
          "ses:GetEmailIdentity",
          "ses:PutEmailIdentityMailFromAttributes",
        ],
        resources: identityArns,
        type: "aws.permission",
      },
      {
        actions: [
          "ses:CreateReceiptRule",
          "ses:CreateReceiptRuleSet",
          "ses:DeleteReceiptRule",
          "ses:SetActiveReceiptRuleSet",
          "ses:UpdateReceiptRule",
        ],
        conditions: [
          {
            test: "StringEquals",
            values: [region.region],
            variable: "aws:RequestedRegion",
          },
        ],
        resources: ["*"],
        type: "aws.permission",
      },
      {
        actions: ["iam:PassRole"],
        conditions: [
          {
            test: "StringEquals",
            values: ["ses.amazonaws.com"],
            variable: "iam:PassedToService",
          },
        ],
        resources: [mailReceiptRole.arn],
        type: "aws.permission",
      },
    ],
    properties: {},
  });

  return {
    mailBucket,
    mailIngress,
    mailIngressToken,
    mailOutboundConfigurationSet,
    mailOutboundFeedbackDeadLetterQueue,
    mailOutboundFeedbackTopic,
    mailReceiptProcessor,
    mailReceiptRole,
    mailReceiptTopic,
    mailSendResources,
    webAwsPermissions,
  };
};
