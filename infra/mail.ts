import { stagingDomain } from "@quieter/env/sst";

import { createAgentInboxDomain } from "./agent-inbox-domain";
import type { DeploymentContext } from "./runtime";
import {
  getMailDatabaseResources,
  getMailProcessingResources,
  requireSecretResource,
} from "./secrets";
import { deploymentEnvironment, staging } from "./stage";
import type { SecretResource, SecretResources } from "./types";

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

type ResolvedMailTarget = {
  readonly accountId: string;
  readonly agentInboxZoneId: string | null;
  readonly alarmNamePrefix: string | null;
  readonly bucketPolicyPaths: readonly string[];
  readonly databaseEnvironment: Record<string, $util.Input<string>>;
  readonly databaseLinks: SecretResource[];
  readonly deploymentEnvironment: string;
  readonly feedbackProcessorName: string;
  readonly feedbackTopicName: string;
  readonly identityArns: string[];
  readonly liveSyncUrl: $util.Input<string>;
  readonly mailIngressToken: SecretResource;
  readonly mailSendResources: string[];
  readonly mode: "official" | "operator";
  readonly outboundConfigurationSetName: string;
  readonly processingBaseEnvironment: Record<string, $util.Input<string>>;
  readonly processingLinks: SecretResource[];
  readonly r2AccountId: string;
  readonly r2Bucket: string;
  readonly r2Endpoint: string;
  readonly receiptRoleName: string | undefined;
  readonly receiptRuleActions: string[];
  readonly receiptRuleSetName: string;
  readonly region: string;
  readonly sentryEnvironment: string;
};

const resolveOfficialTarget = async (
  context: DeploymentContext,
  secretResources: SecretResources,
  liveSyncUrl: $util.Input<string>,
  agentInboxZoneId: string | null,
  accountId: string,
  region: string
): Promise<ResolvedMailTarget> => {
  if (staging) {
    if (region !== "eu-west-1") {
      throw new Error("Staging mail must be deployed to eu-west-1.");
    }
    const active = await aws.ses.getActiveReceiptRuleSet();
    if (active.ruleSetName !== mailReceiptRuleSetName) {
      throw new Error(
        `Staging requires the active SES receipt rule set ${mailReceiptRuleSetName} in eu-west-1.`
      );
    }
  }
  const identityArns = mailIdentityArns(region, accountId);
  const outboundConfigurationSetName = `quieter-${$app.stage}-outbound`;
  const mailSendResources = staging
    ? [
        ...identityArns,
        `arn:aws:ses:${region}:${accountId}:configuration-set/${outboundConfigurationSetName}`,
      ]
    : ["*"];

  return {
    accountId,
    agentInboxZoneId,
    alarmNamePrefix: staging ? "quieter-staging" : null,
    bucketPolicyPaths: [
      `${legacyMailObjectKeyPrefix}*`,
      `${mailObjectKeyPrefix}*`,
    ],
    databaseEnvironment: {},
    databaseLinks: getMailDatabaseResources(secretResources),
    deploymentEnvironment,
    feedbackProcessorName: staging
      ? "Handler"
      : "MailOutboundFeedbackProcessor",
    feedbackTopicName: staging ? "Feedback" : "MailOutboundFeedbackTopic",
    identityArns,
    liveSyncUrl,
    mailIngressToken: requireSecretResource(
      secretResources,
      "MAIL_INGEST_TOKEN"
    ),
    mailSendResources,
    mode: "official",
    outboundConfigurationSetName,
    processingBaseEnvironment: {
      ...context.gmailLiveEnvironment,
      ...context.billingEnvironment,
      ...context.releaseEnvironment,
      ...context.sentryEnvironment,
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED: context.mailAutomationAiEnabled,
    },
    processingLinks: getMailProcessingResources(secretResources),
    r2AccountId: context.env.R2_ACCOUNT_ID ?? "",
    r2Bucket: context.env.R2_BUCKET ?? "",
    r2Endpoint: context.env.R2_ENDPOINT ?? "",
    receiptRoleName: staging ? "quieter-staging-MailReceiptRole" : undefined,
    receiptRuleActions: [
      "ses:CreateReceiptRule",
      "ses:DeleteReceiptRule",
      "ses:UpdateReceiptRule",
      ...(staging
        ? ["ses:DescribeActiveReceiptRuleSet"]
        : ["ses:CreateReceiptRuleSet", "ses:SetActiveReceiptRuleSet"]),
    ],
    receiptRuleSetName: mailReceiptRuleSetName,
    region,
    sentryEnvironment: context.sentryEnvironment.SENTRY_ENVIRONMENT,
  };
};

export const provisionMailResources = (target: ResolvedMailTarget) => {
  const {
    accountId,
    alarmNamePrefix,
    identityArns,
    mailIngressToken,
    mailSendResources,
    outboundConfigurationSetName,
    receiptRuleSetName,
    region,
  } = target;

  // Dedicated operator rule sets stay inactive until the operator explicitly activates routing.
  const mailReceiptRuleSet =
    target.mode === "operator"
      ? new aws.ses.ReceiptRuleSet(
          "MailReceiptRuleSet",
          { ruleSetName: receiptRuleSetName },
          { protect: true }
        )
      : undefined;

  const mailReceiptRuleSourceArn = `arn:aws:ses:${region}:${accountId}:receipt-rule-set/${receiptRuleSetName}:receipt-rule/*`;
  const mailBucket = new sst.aws.Bucket("MailBucket", {
    policy: [
      {
        actions: ["s3:PutObject"],
        conditions: [
          {
            test: "StringEquals",
            values: [accountId],
            variable: "aws:SourceAccount",
          },
          {
            test: "ArnLike",
            values: [mailReceiptRuleSourceArn],
            variable: "aws:SourceArn",
          },
        ],
        paths: [...target.bucketPolicyPaths],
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
          // Longer than the receipt queue (4 days) and its dead letters (14 days).
          expiration: {
            days: 21,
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
    // IAM names are shared across regions. The prefix isolates staging and operator stages.
    ...(target.receiptRoleName === undefined
      ? {}
      : { name: target.receiptRoleName }),
    assumeRolePolicy: $jsonStringify({
      Statement: [
        {
          Action: "sts:AssumeRole",
          Condition: {
            ArnLike: {
              "aws:SourceArn": mailReceiptRuleSourceArn,
            },
            StringEquals: {
              "aws:SourceAccount": accountId,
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
            Resource: target.bucketPolicyPaths.map((pathPattern) =>
              mailBucket.arn.apply((arn) => `${arn}/${pathPattern}`)
            ),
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
  if (target.mode === "official" && target.agentInboxZoneId !== null) {
    createAgentInboxDomain({
      bucketName: mailBucket.name,
      configurationSetName: mailOutboundConfigurationSet.configurationSetName,
      objectKeyPrefix: mailObjectKeyPrefix,
      receiptPolicy: mailReceiptRolePolicy,
      region,
      roleArn: mailReceiptRole.arn,
      ruleSetName: receiptRuleSetName,
      topicArn: mailReceiptTopic.arn,
      zoneId: target.agentInboxZoneId,
    });
  }
  const mailOutboundFeedbackTopic = new sst.aws.SnsTopic(
    target.feedbackTopicName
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
                "aws:SourceAccount": accountId,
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
      ...(alarmNamePrefix === null
        ? {}
        : { name: `${alarmNamePrefix}-MailOutboundFeedbackDeadLetterAlarm` }),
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
  mailOutboundFeedbackTopic.subscribe(target.feedbackProcessorName, {
    environment: {
      ...target.databaseEnvironment,
      QUIETER_DEPLOYMENT_ENV: target.deploymentEnvironment,
      SENTRY_ENVIRONMENT: target.sentryEnvironment,
      SES_FEEDBACK_TOPIC_ARN: mailOutboundFeedbackTopic.arn,
    },
    handler: "packages/aws/src/outbound-feedback.handler",
    link: [mailOutboundFeedbackDeadLetterQueue, ...target.databaseLinks],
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
  });

  void mailOutboundFeedbackEventDestination;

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
                    "aws:SourceAccount": accountId,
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
  const mailReceiptDeadLetterAlarm = new aws.cloudwatch.MetricAlarm(
    "MailReceiptDeadLetterAlarm",
    {
      ...(alarmNamePrefix === null
        ? {}
        : { name: `${alarmNamePrefix}-MailReceiptDeadLetterAlarm` }),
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
    }
  );
  const mailReceiptBacklogAlarm = new aws.cloudwatch.MetricAlarm(
    "MailReceiptBacklogAlarm",
    {
      ...(alarmNamePrefix === null
        ? {}
        : { name: `${alarmNamePrefix}-MailReceiptBacklogAlarm` }),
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
    }
  );
  const sendPermission = {
    actions: ["ses:SendEmail", "ses:SendRawEmail"],
    resources: mailSendResources,
  };
  const mailProcessingEnvironment = {
    ...target.processingBaseEnvironment,
    MAIL_UPDATES_URL: target.liveSyncUrl,
    R2_ACCOUNT_ID: target.r2AccountId,
    R2_BUCKET: target.r2Bucket,
    R2_ENDPOINT: target.r2Endpoint,
    SES_CONFIGURATION_SET_NAME: outboundConfigurationSetName,
  };
  const mailProcessingLinks = [mailBucket, ...target.processingLinks];
  const mailReceiptProcessor = mailReceiptQueue.subscribe(
    {
      environment: mailProcessingEnvironment,
      handler: "packages/aws/src/receipt.handler",
      link: mailProcessingLinks,
      permissions: [
        sendPermission,
        // Mail to a stopped agent inbox goes back to its sender.
        { actions: ["ses:SendBounce"], resources: mailSendResources },
      ],
      timeout: "60 seconds",
    },
    {
      batch: { partialResponses: true, size: 1 },
      // A flood of mail waits in the queue instead of using every connection
      // to the database.
      transform: {
        eventSourceMapping: { scalingConfig: { maximumConcurrency: 50 } },
      },
    }
  );

  const mailIngress = new sst.aws.Function("MailIngress", {
    environment: mailProcessingEnvironment,
    handler: "packages/aws/src/inbound.handler",
    link: [...mailProcessingLinks, mailIngressToken],
    permissions: [sendPermission],
    timeout: "60 seconds",
    url: true,
  });
  const receiptRulePermissions = [
    {
      actions: target.receiptRuleActions,
      conditions: [
        {
          test: "StringEquals",
          values: [region],
          variable: "aws:RequestedRegion",
        },
      ],
      resources: ["*"],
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
    },
  ];
  const webAwsPermissions = new sst.Linkable("WebAwsPermissions", {
    include: [
      {
        ...sendPermission,
        type: "aws.permission",
      },
      {
        actions: [
          "ses:CreateEmailIdentity",
          "ses:DeleteEmailIdentity",
          "ses:GetEmailIdentity",
          "ses:PutEmailIdentityMailFromAttributes",
          ...(target.mode === "operator"
            ? ["ses:TagResource", "ses:ListTagsForResource"]
            : []),
        ],
        resources: identityArns,
        type: "aws.permission",
      },
      ...receiptRulePermissions.map((permission) => ({
        ...permission,
        type: "aws.permission" as const,
      })),
    ],
    properties: {},
  });

  return {
    cleanupEnvironment: {
      ...target.databaseEnvironment,
      QUIETER_DEPLOYMENT_ENV: target.deploymentEnvironment,
      SENTRY_ENVIRONMENT: target.sentryEnvironment,
    },
    cleanupLinks: target.databaseLinks,
    mailBucket,
    mailIdentityArns: identityArns,
    mailIngress,
    mailIngressToken,
    mailOutboundConfigurationSet,
    mailOutboundFeedbackDeadLetterAlarm,
    mailOutboundFeedbackDeadLetterQueue,
    mailOutboundFeedbackTopic,
    mailReceiptBacklogAlarm,
    mailReceiptDeadLetterAlarm,
    mailReceiptDeadLetterQueue,
    mailReceiptProcessor,
    mailReceiptQueue,
    mailReceiptRole,
    mailReceiptRuleSet,
    mailReceiptRuleSetName: receiptRuleSetName,
    mailReceiptTopic,
    mailSendResources,
    operator: target.mode === "operator",
    receiptRulePermissions,
    webAwsPermissions,
  };
};

export type MailResources = ReturnType<typeof provisionMailResources>;

export const createMailResources = async (
  context: DeploymentContext,
  secretResources: SecretResources,
  liveSyncUrl: $util.Input<string>,
  agentInboxZoneId: string | null
) => {
  const callerIdentity = await aws.getCallerIdentity({});
  const region = await aws.getRegion({});
  const target = await resolveOfficialTarget(
    context,
    secretResources,
    liveSyncUrl,
    agentInboxZoneId,
    callerIdentity.accountId,
    region.region
  );
  return provisionMailResources(target);
};
