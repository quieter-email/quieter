import { AGENT_INBOX_DOMAIN } from "../packages/mail/src/agent-inboxes";
import type { DeploymentContext } from "./runtime";
import { production } from "./stage";

const domain = AGENT_INBOX_DOMAIN;
const mailFromDomain = `bounce.${domain}`;

export const prepareAgentInboxDomain = async (
  rollout: DeploymentContext["env"]["QUIETER_AGENT_INBOX_ROLLOUT"],
  ruleSetName: string
) => {
  if (rollout === "off") {
    return null;
  }
  if (!production || $dev) {
    throw new Error("The shared inbox domain belongs to the production stage.");
  }
  const [zone, active] = await Promise.all([
    cloudflare.getZone({ filter: { name: "quieter.dev", status: "active" } }),
    aws.ses.getActiveReceiptRuleSet(),
  ]);
  if (active.ruleSetName !== ruleSetName) {
    throw new Error(
      `The managed receipt rule set ${ruleSetName} must be active.`
    );
  }
  if (rollout === "active") {
    // The provider exposes the configured MAIL FROM domain but omits its verification status.
    const { GetEmailIdentityCommand, SESv2Client } =
      await import("@aws-sdk/client-sesv2");
    const client = new SESv2Client({ region: active.region });
    try {
      const identity = await client.send(
        new GetEmailIdentityCommand({ EmailIdentity: domain })
      );
      if (
        identity.VerifiedForSendingStatus !== true ||
        identity.DkimAttributes?.SigningEnabled !== true ||
        identity.DkimAttributes.Status !== "SUCCESS"
      ) {
        throw new Error(
          `Verify ${domain} and enable DKIM signing before enabling agent inboxes.`
        );
      }
      const sender = identity.MailFromAttributes;
      if (
        sender?.MailFromDomain !== mailFromDomain ||
        sender.MailFromDomainStatus !== "SUCCESS" ||
        sender.BehaviorOnMxFailure !== "REJECT_MESSAGE"
      ) {
        throw new Error(
          `Verify MAIL FROM for ${mailFromDomain} with rejection on MX failure before enabling agent inboxes.`
        );
      }
    } finally {
      client.destroy();
    }
  }
  return zone.id;
};

export const createAgentInboxDomain = (input: {
  bucketName: $util.Input<string>;
  configurationSetName: $util.Input<string>;
  objectKeyPrefix: string;
  receiptPolicy: aws.iam.RolePolicy;
  region: string;
  roleArn: $util.Input<string>;
  ruleSetName: string;
  topicArn: $util.Input<string>;
  zoneId: string;
}) => {
  const identity = new aws.sesv2.EmailIdentity(
    "AgentInboxIdentity",
    {
      configurationSetName: input.configurationSetName,
      dkimSigningAttributes: { nextSigningKeyLength: "RSA_2048_BIT" },
      emailIdentity: domain,
    },
    { protect: true }
  );
  const dns = { proxied: false, ttl: 300, zoneId: input.zoneId };
  for (const index of [0, 1, 2]) {
    const token = identity.dkimSigningAttributes.apply(({ tokens }) => {
      const selector = tokens[index];
      if (!selector) {
        throw new Error(`Missing DKIM selector for ${domain}.`);
      }
      return selector;
    });
    void new cloudflare.DnsRecord(`AgentInboxDkim${index}`, {
      ...dns,
      content: $interpolate`${token}.dkim.amazonses.com`,
      name: $interpolate`${token}._domainkey.${domain}`,
      type: "CNAME",
    });
  }
  const feedback = new cloudflare.DnsRecord("AgentInboxBounceMx", {
    ...dns,
    content: `feedback-smtp.${input.region}.amazonses.com`,
    name: mailFromDomain,
    priority: 10,
    type: "MX",
  });
  void new cloudflare.DnsRecord("AgentInboxSpf", {
    ...dns,
    content: '"v=spf1 include:amazonses.com -all"',
    name: mailFromDomain,
    type: "TXT",
  });
  void new cloudflare.DnsRecord("AgentInboxDmarc", {
    ...dns,
    content: '"v=DMARC1; p=quarantine"',
    name: `_dmarc.${domain}`,
    type: "TXT",
  });
  void new aws.sesv2.EmailIdentityMailFromAttributes("AgentInboxMailFrom", {
    behaviorOnMxFailure: "REJECT_MESSAGE",
    emailIdentity: identity.emailIdentity,
    mailFromDomain: feedback.name,
  });
  const rule = new aws.ses.ReceiptRule(
    "AgentInboxReceipt",
    {
      enabled: true,
      name: "quieter-agent-inboxes",
      recipients: [identity.emailIdentity],
      ruleSetName: input.ruleSetName,
      s3Actions: [
        {
          bucketName: input.bucketName,
          iamRoleArn: input.roleArn,
          objectKeyPrefix: input.objectKeyPrefix,
          position: 1,
          topicArn: input.topicArn,
        },
      ],
      scanEnabled: true,
      tlsPolicy: "Optional",
    },
    { dependsOn: [input.receiptPolicy], protect: true }
  );
  void new cloudflare.DnsRecord(
    "AgentInboxInboundMx",
    {
      ...dns,
      content: `inbound-smtp.${input.region}.amazonaws.com`,
      name: domain,
      priority: 10,
      type: "MX",
    },
    { dependsOn: [rule], protect: true }
  );
};
