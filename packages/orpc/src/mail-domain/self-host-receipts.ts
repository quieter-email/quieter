import type { ReceiptRule, SESClient } from "@aws-sdk/client-ses";
import { ORPCError } from "@orpc/server";

const isSameRule = (existing: ReceiptRule, expected: ReceiptRule) => {
  const action = existing.Actions?.[0]?.S3Action;
  const destination = expected.Actions?.[0]?.S3Action;
  return (
    existing.Recipients?.length === 1 &&
    existing.Recipients[0] === expected.Recipients?.[0] &&
    existing.Actions?.length === 1 &&
    action !== undefined &&
    destination !== undefined &&
    action.BucketName === destination.BucketName &&
    action.IamRoleArn === destination.IamRoleArn &&
    action.TopicArn === destination.TopicArn &&
    action.ObjectKeyPrefix === destination.ObjectKeyPrefix &&
    action.KmsKeyArn === undefined &&
    existing.ScanEnabled === expected.ScanEnabled &&
    existing.Enabled === expected.Enabled &&
    existing.TlsPolicy === expected.TlsPolicy
  );
};

const overlapsDomain = (rule: ReceiptRule, domain: string) =>
  rule.Recipients === undefined ||
  rule.Recipients.length === 0 ||
  rule.Recipients.some((recipient) => {
    const target = recipient.toLowerCase().split("@").at(-1);
    return (
      target === domain ||
      (target?.startsWith(".") === true && domain.endsWith(target))
    );
  });

export const inspectSelfHostReceiptRule = async (
  client: SESClient,
  ruleSetName: string,
  expected: ReceiptRule
) => {
  const { DescribeActiveReceiptRuleSetCommand, DescribeReceiptRuleSetCommand } =
    await import("@aws-sdk/client-ses");
  const active = await client.send(new DescribeActiveReceiptRuleSetCommand({}));
  const isActive = active.Metadata?.Name === ruleSetName;
  const configured = isActive
    ? active
    : await client.send(
        new DescribeReceiptRuleSetCommand({ RuleSetName: ruleSetName })
      );
  if (configured.Metadata?.Name !== ruleSetName) {
    throw new ORPCError("CONFLICT", {
      message:
        "Ask the administrator to check this installation's incoming mail settings.",
    });
  }
  const rules = configured.Rules ?? [];
  const existing = rules.find((rule) => rule.Name === expected.Name);
  if (existing && !isSameRule(existing, expected)) {
    throw new ORPCError("CONFLICT", {
      message:
        "A different incoming mail rule uses this name. Ask the administrator to review it.",
    });
  }
  return { existing, isActive, rules };
};

export const configureSelfHostReceiptRule = async (
  client: SESClient,
  ruleSetName: string,
  rule: ReceiptRule,
  domain: string,
  configureReceiving: boolean
) => {
  const { existing, isActive, rules } = await inspectSelfHostReceiptRule(
    client,
    ruleSetName,
    rule
  );
  if (
    rules.some((other) => other !== existing && overlapsDomain(other, domain))
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        "Another rule covers this domain. Ask the administrator to review incoming mail routing.",
    });
  }
  if (existing === undefined) {
    if (!configureReceiving) {
      throw new ORPCError("CONFLICT", {
        message:
          "Verify ownership and configure incoming mail for this domain.",
      });
    }
    const { CreateReceiptRuleCommand } = await import("@aws-sdk/client-ses");
    await client.send(
      new CreateReceiptRuleCommand({ Rule: rule, RuleSetName: ruleSetName })
    );
  }
  if (!isActive) {
    throw new ORPCError("CONFLICT", {
      message:
        "The incoming rule is ready. Ask the administrator to review existing routes and activate this installation's rule set before changing MX records.",
    });
  }
};
