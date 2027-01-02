import { createHash } from "node:crypto";
import { resolveCname, resolveMx, resolveTxt } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ReceiptRule, SESClient } from "@aws-sdk/client-ses";
import type {
  SESv2Client,
  GetEmailIdentityCommandOutput,
} from "@aws-sdk/client-sesv2";
import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { member } from "@quieter/database/schema";
import type { MailDomainDnsRecord } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { AGENT_INBOX_DOMAIN } from "@quieter/mail/agent-inboxes";
import {
  isMailDomainAllowed,
  isMailRegionAllowed,
} from "@quieter/mail/staging-recipients";
import { reportError } from "@quieter/observability";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { assertTeamActive } from "../gmail-live/team";
import { assertLocalMailDomain } from "../local-managed-mail";
import type { MailDomainCheck } from "./records";
import {
  configureSelfHostReceiptRule,
  inspectSelfHostReceiptRule,
} from "./self-host-receipts";

type MxLookupRecord = {
  exchange: string;
  priority: number;
};

export type MailDomainDnsLookup = {
  resolveCname: (name: string) => Promise<string[]>;
  resolveMx: (name: string) => Promise<MxLookupRecord[]>;
  resolveTxt: (name: string) => Promise<string[][]>;
};

type ReceiptRuleConfig = {
  bucketName: string;
  roleArn: string;
  ruleSetName: string;
  topicArn: string;
};

type SstOutputs = {
  mailBucket?: string;
  mailReceiptRoleArn?: string;
  mailReceiptRuleSetName?: string;
  mailReceiptTopicArn?: string;
};

const MAIL_OBJECT_KEY_PREFIX = "ses/landing/";
const DEFAULT_RECEIPT_RULE_SET_NAME = "quieter-mail";
const STAGING_RECEIPT_RULE_SET_NAME = "quieter-staging-mail";

let sesClient: SESClient | null = null;
let sesv2Client: SESv2Client | null = null;
let sstOutputs: SstOutputs | null | undefined;

export const defaultDnsLookup = {
  resolveCname,
  resolveMx,
  resolveTxt,
} satisfies MailDomainDnsLookup;

export const getAwsRegion = () => {
  const region = serverEnv.AWS_REGION ?? serverEnv.AWS_DEFAULT_REGION;

  if (!region || !isMailRegionAllowed(region)) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Mail domain setup is temporarily unavailable.",
    });
  }

  return region;
};

const getSesClient = async (): Promise<SESClient> => {
  const { SESClient } = await import("@aws-sdk/client-ses");
  // The provider allows one change per second for the whole account.
  sesClient ??= new SESClient({
    maxAttempts: 6,
    region: getAwsRegion(),
    retryMode: "adaptive",
  });
  return sesClient;
};

const getSesv2Client = async (): Promise<SESv2Client> => {
  const { SESv2Client } = await import("@aws-sdk/client-sesv2");
  sesv2Client ??= new SESv2Client({ region: getAwsRegion() });
  return sesv2Client;
};

const assertProviderMailDomain = (domain: string) => {
  assertLocalMailDomain();
  if (
    (serverEnv.QUIETER_SELF_HOSTED === true) !==
    (serverEnv.QUIETER_SELF_HOST_MANAGED === true)
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "Managed mail is unavailable on this installation.",
    });
  }
  if (!isMailDomainAllowed(domain)) {
    throw new ORPCError("FORBIDDEN", {
      message: "Staging can only use staging.quieter.email and its subdomains.",
    });
  }
};

const resolveReceiptRuleSetName = (outputs: SstOutputs | null) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    if (!serverEnv.MAIL_RECEIPT_RULE_SET_NAME) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "This installation's incoming mail settings are incomplete.",
      });
    }
    return serverEnv.MAIL_RECEIPT_RULE_SET_NAME;
  }
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "staging") {
    return STAGING_RECEIPT_RULE_SET_NAME;
  }
  return (
    serverEnv.MAIL_RECEIPT_RULE_SET_NAME ||
    (outputs?.mailReceiptRuleSetName?.trim() ?? DEFAULT_RECEIPT_RULE_SET_NAME)
  );
};

const toLookupName = (name: string) => name.replace(/\.$/u, "").toLowerCase();

const normalizeDnsValue = (value: string) =>
  value.replace(/\.$/u, "").toLowerCase();

const isValidDmarcRecord = (value: string) => {
  const tags = value.split(";").map((tag) => tag.trim().toLowerCase());
  return (
    tags[0] === "v=dmarc1" &&
    tags.some(
      (tag) => tag === "p=none" || tag === "p=quarantine" || tag === "p=reject"
    )
  );
};

const isValidMailFromSpfRecord = (value: string) => {
  const terms = value.trim().split(/\s+/u);
  return (
    terms[0] === "v=spf1" &&
    terms.includes("include:amazonses.com") &&
    (terms.includes("-all") || terms.includes("~all"))
  );
};

const isAwsAlreadyExistsError = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  error !== undefined &&
  "name" in error &&
  (error.name === "AlreadyExistsException" || error.name === "AlreadyExists");

const isAwsNotFoundError = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "name" in error &&
  (error.name === "NotFoundException" ||
    error.name === "NotFound" ||
    error.name === "RuleDoesNotExistException" ||
    error.name === "RuleSetDoesNotExistException");

export const assertUserOrganizationMember = async (
  input: {
    organizationId: string;
    resource?: "mailbox";
    userId: string;
  },
  database: Pick<typeof db, "select"> = db,
  lock?: "share"
) => {
  const membershipQuery = database
    .select({ id: member.id, role: member.role })
    .from(member)
    .where(
      and(
        eq(member.organizationId, input.organizationId),
        eq(member.userId, input.userId)
      )
    )
    .limit(1);
  const [membership] = await (lock === undefined
    ? membershipQuery
    : membershipQuery.for(lock));

  if (membership === undefined) {
    throw new ORPCError("NOT_FOUND", {
      data: input.resource ? { resource: input.resource } : undefined,
      message: "Team not found.",
    });
  }

  await assertTeamActive(input.organizationId, database);
  return membership;
};

export const hasOrganizationManagerRole = (role: string) =>
  role
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .some((part) => part === "admin" || part === "owner");

export const assertUserCanManageMailDomains = async (input: {
  organizationId: string;
  userId: string;
}) => {
  const membership = await assertUserOrganizationMember(input);

  if (!hasOrganizationManagerRole(membership.role)) {
    throw new ORPCError("FORBIDDEN", {
      message: "Only admins and owners can manage team domains.",
    });
  }
};

export const assertUserCanManageOrganizationSettings = async (
  input: {
    organizationId: string;
    userId: string;
  },
  database: Pick<typeof db, "select"> = db,
  lock?: "share"
) => {
  const membership = await assertUserOrganizationMember(input, database, lock);

  if (!hasOrganizationManagerRole(membership.role)) {
    throw new ORPCError("FORBIDDEN", {
      message: "Only admins and owners can manage team settings.",
    });
  }
};

const installationTag = () => {
  if (serverEnv.QUIETER_SELF_HOSTED !== true) {
    return null;
  }
  const installation = serverEnv.QUIETER_SELF_HOST_INSTALLATION;
  if (serverEnv.QUIETER_SELF_HOST_MANAGED !== true || !installation) {
    throw new ORPCError("FORBIDDEN", {
      message: "The managed mail installation is not configured.",
    });
  }
  return { Key: "QuieterInstallation", Value: installation };
};

export const getEmailIdentity = async (domain: string) => {
  const tag = installationTag();
  const { GetEmailIdentityCommand } = await import("@aws-sdk/client-sesv2");
  const client = await getSesv2Client();
  const identity = await client.send(
    new GetEmailIdentityCommand({ EmailIdentity: domain })
  );
  if (
    tag &&
    identity.Tags?.some(
      ({ Key, Value }) => Key === tag.Key && Value === tag.Value
    ) !== true
  ) {
    throw new ORPCError("CONFLICT", {
      message:
        "This sending identity belongs to another installation. Choose an unused domain or subdomain.",
    });
  }
  return identity;
};

export const createOrLoadEmailIdentity = async (domain: string) => {
  assertProviderMailDomain(domain);
  const tag = installationTag();
  try {
    const { CreateEmailIdentityCommand } =
      await import("@aws-sdk/client-sesv2");
    const client = await getSesv2Client();
    return await client.send(
      new CreateEmailIdentityCommand({
        DkimSigningAttributes: { NextSigningKeyLength: "RSA_2048_BIT" },
        EmailIdentity: domain,
        ...(tag && { Tags: [tag] }),
      })
    );
  } catch (error) {
    if (!isAwsAlreadyExistsError(error)) {
      throw error;
    }

    return await getEmailIdentity(domain);
  }
};

export const ensureMailFromDomain = async (input: {
  domain: string;
  mailFromDomain: string;
}) => {
  const { PutEmailIdentityMailFromAttributesCommand } =
    await import("@aws-sdk/client-sesv2");
  const client = await getSesv2Client();
  assertProviderMailDomain(input.domain);
  await client.send(
    new PutEmailIdentityMailFromAttributesCommand({
      BehaviorOnMxFailure: "REJECT_MESSAGE",
      EmailIdentity: input.domain,
      MailFromDomain: input.mailFromDomain,
    })
  );
};

export const getDkimTokens = (identity: GetEmailIdentityCommandOutput) => {
  const tokens = identity.DkimAttributes?.Tokens?.filter(Boolean) ?? [];

  if (tokens.length === 0) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Could not prepare the required domain records.",
    });
  }

  return tokens;
};

export const isSesIdentityVerified = (
  identity: GetEmailIdentityCommandOutput
) =>
  identity.VerifiedForSendingStatus === true &&
  identity.DkimAttributes?.Status === "SUCCESS";

const sstOutputsSchema = z.object({
  mailBucket: z.string().optional(),
  mailReceiptRoleArn: z.string().optional(),
  mailReceiptRuleSetName: z.string().optional(),
  mailReceiptTopicArn: z.string().optional(),
});

const getSstOutputPaths = (moduleDirectory: string) => [
  ...new Set(
    [
      path.join(process.cwd(), ".sst", "outputs.json"),
      path.join(process.cwd(), "..", "..", ".sst", "outputs.json"),
      path.join(moduleDirectory, "..", "..", "..", ".sst", "outputs.json"),
    ].map((outputPath) => path.resolve(outputPath))
  ),
];

const readSstOutputsFromPath = async (
  outputPath: string
): Promise<SstOutputs | null> => {
  try {
    const raw = await readFile(outputPath, "utf-8");
    const parsed = sstOutputsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

const loadSstOutputs = async (): Promise<SstOutputs | null> => {
  if (sstOutputs !== undefined) {
    return sstOutputs;
  }

  const moduleDirectory = import.meta.dirname;
  if (typeof moduleDirectory !== "string") {
    return null;
  }

  const outputPaths = getSstOutputPaths(moduleDirectory);
  const loadedOutputCandidates = await Promise.all(
    outputPaths.map(
      async (outputPath) => await readSstOutputsFromPath(outputPath)
    )
  );
  const loadedOutputs = loadedOutputCandidates.find(
    (outputs) => outputs !== null
  );

  sstOutputs = loadedOutputs ?? null;
  return sstOutputs;
};

const getReceiptRuleConfig = async (): Promise<ReceiptRuleConfig> => {
  const outputs =
    serverEnv.QUIETER_SELF_HOSTED === true ||
    (serverEnv.MAIL_BUCKET &&
      serverEnv.MAIL_RECEIPT_TOPIC_ARN &&
      serverEnv.MAIL_RECEIPT_ROLE_ARN &&
      serverEnv.MAIL_RECEIPT_RULE_SET_NAME)
      ? null
      : await loadSstOutputs();
  const bucketName = serverEnv.MAIL_BUCKET || outputs?.mailBucket?.trim();
  const topicArn =
    serverEnv.MAIL_RECEIPT_TOPIC_ARN || outputs?.mailReceiptTopicArn?.trim();
  const roleArn =
    serverEnv.MAIL_RECEIPT_ROLE_ARN || outputs?.mailReceiptRoleArn?.trim();
  const ruleSetName = resolveReceiptRuleSetName(outputs);

  if (!bucketName || !topicArn || !roleArn) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message:
        "Mail receipt rule configuration is missing. Set MAIL_BUCKET, MAIL_RECEIPT_TOPIC_ARN, and MAIL_RECEIPT_ROLE_ARN.",
    });
  }

  return {
    bucketName,
    roleArn,
    ruleSetName,
    topicArn,
  };
};

const getSharedRuleName = (rule: number) => `quieter-domains-${rule}`;

/** Domains used to have a rule of their own. */
const getSingleDomainRuleName = (domain: string) => {
  const slug = domain.replaceAll(/[^a-z0-9-]/gu, "-").replaceAll(/-+/gu, "-");
  const hash = createHash("sha256").update(domain).digest("hex").slice(0, 12);

  return `quieter-${slug.slice(0, 40)}-${hash}`;
};

const buildReceiptRule = (
  name: string,
  domains: string[],
  config: ReceiptRuleConfig
): ReceiptRule => ({
  Actions: [
    {
      S3Action: {
        BucketName: config.bucketName,
        IamRoleArn: config.roleArn,
        ObjectKeyPrefix: MAIL_OBJECT_KEY_PREFIX,
        TopicArn: config.topicArn,
      },
    },
  ],
  Enabled: true,
  Name: name,
  Recipients: domains,
  ScanEnabled: true,
  TlsPolicy: "Optional",
});

export const ensureSelfHostReceiptRule = async (
  domain: string,
  configureReceiving: boolean
) => {
  assertProviderMailDomain(domain);
  const config = await getReceiptRuleConfig();
  await configureSelfHostReceiptRule(
    await getSesClient(),
    config.ruleSetName,
    buildReceiptRule(getSingleDomainRuleName(domain), [domain], config),
    domain,
    configureReceiving
  );
};

/** Staging shares an account with production and never replaces the active set. */
const activateReceiptRuleSet = async (ruleSetName: string) => {
  const {
    CreateReceiptRuleSetCommand,
    DescribeActiveReceiptRuleSetCommand,
    SetActiveReceiptRuleSetCommand,
  } = await import("@aws-sdk/client-ses");
  const client = await getSesClient();
  if (serverEnv.QUIETER_DEPLOYMENT_ENV === "staging") {
    const active = await client.send(
      new DescribeActiveReceiptRuleSetCommand({})
    );
    if (active.Metadata?.Name !== ruleSetName) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "The staging mail receipt rule set is not active.",
      });
    }
    return;
  }
  try {
    await client.send(
      new CreateReceiptRuleSetCommand({ RuleSetName: ruleSetName })
    );
  } catch (error) {
    if (!isAwsAlreadyExistsError(error)) {
      throw error;
    }
  }
  await client.send(
    new SetActiveReceiptRuleSetCommand({ RuleSetName: ruleSetName })
  );
};

const deleteReceiptRule = async (name: string, domain?: string) => {
  assertLocalMailDomain();
  const outputs =
    serverEnv.QUIETER_SELF_HOSTED !== true &&
    serverEnv.MAIL_RECEIPT_RULE_SET_NAME === undefined
      ? await loadSstOutputs()
      : null;
  const { DeleteReceiptRuleCommand } = await import("@aws-sdk/client-ses");
  const client = await getSesClient();
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    if (!domain) {
      throw new Error("Self-hosted installations use dedicated domain rules.");
    }
    const config = await getReceiptRuleConfig();
    const { existing } = await inspectSelfHostReceiptRule(
      client,
      config.ruleSetName,
      buildReceiptRule(name, [domain], config)
    );
    if (!existing) {
      return;
    }
  }
  try {
    await client.send(
      new DeleteReceiptRuleCommand({
        RuleName: name,
        RuleSetName: resolveReceiptRuleSetName(outputs),
      })
    );
  } catch (error) {
    if (!isAwsNotFoundError(error)) {
      throw error;
    }
  }
};

export const deleteSingleDomainReceiptRule = async (domain: string) => {
  assertProviderMailDomain(domain);
  await deleteReceiptRule(getSingleDomainRuleName(domain), domain);
};

/** Makes a shared rule accept mail for exactly these domains. */
export const writeSharedReceiptRule = async (
  rule: number,
  domains: string[]
) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    throw new Error("Self-hosted installations use dedicated domain rules.");
  }
  // A rule without recipients would accept mail for every domain.
  if (domains.length === 0) {
    await deleteReceiptRule(getSharedRuleName(rule));
    return;
  }
  for (const domain of domains) {
    assertProviderMailDomain(domain);
  }
  const config = await getReceiptRuleConfig();
  const request = {
    Rule: buildReceiptRule(getSharedRuleName(rule), domains, config),
    RuleSetName: config.ruleSetName,
  };
  const { CreateReceiptRuleCommand, UpdateReceiptRuleCommand } =
    await import("@aws-sdk/client-ses");
  const client = await getSesClient();
  try {
    await client.send(new UpdateReceiptRuleCommand(request));
  } catch (error) {
    if (!isAwsNotFoundError(error)) {
      throw error;
    }
    await activateReceiptRuleSet(config.ruleSetName);
    await client.send(new CreateReceiptRuleCommand(request));
  }
};

/** Sends received mail back. The provider allows this for one day. */
export const returnReceivedMail = async (input: {
  explanation: string;
  providerMessageId: string;
  recipients: string[];
}) => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return;
  }
  assertLocalMailDomain();
  const { SendBounceCommand } = await import("@aws-sdk/client-ses");
  const client = await getSesClient();
  await client.send(
    new SendBounceCommand({
      BounceSender: `mailer-daemon@${AGENT_INBOX_DOMAIN}`,
      BouncedRecipientInfoList: input.recipients.map((recipient) => ({
        Recipient: recipient,
        // 5.2.1 means that the mailbox exists but does not accept mail.
        RecipientDsnFields: { Action: "failed", Status: "5.2.1" },
      })),
      Explanation: input.explanation,
      OriginalMessageId: input.providerMessageId,
    })
  );
};

export const deleteEmailIdentity = async (domain: string) => {
  assertProviderMailDomain(domain);
  const { DeleteEmailIdentityCommand } = await import("@aws-sdk/client-sesv2");
  const client = await getSesv2Client();
  try {
    if (serverEnv.QUIETER_SELF_HOSTED === true) {
      await getEmailIdentity(domain);
    }
    await client.send(
      new DeleteEmailIdentityCommand({ EmailIdentity: domain })
    );
  } catch (error) {
    if (!isAwsNotFoundError(error)) {
      throw error;
    }
  }
};

const checkCnameRecord = async (
  dns: MailDomainDnsLookup,
  record: MailDomainDnsRecord
): Promise<MailDomainCheck> => {
  const expected = [normalizeDnsValue(record.value)];
  let found: string[] = [];

  try {
    const resolvedCnames = await dns.resolveCname(toLookupName(record.name));
    found = resolvedCnames.map(normalizeDnsValue);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !("code" in error) ||
      (error.code !== "ENODATA" && error.code !== "ENOTFOUND")
    ) {
      throw error;
    }
  }

  const ok = found.some((value) => expected.includes(value));

  return {
    expected,
    found,
    message: ok
      ? "DKIM CNAME record is present."
      : "DKIM CNAME record is missing.",
    ok,
    purpose: "dkim",
    recordName: record.name,
  };
};

const checkMxRecord = async (
  dns: MailDomainDnsLookup,
  record: MailDomainDnsRecord
): Promise<MailDomainCheck> => {
  const expected = [
    `${record.priority ?? 10} ${normalizeDnsValue(record.value)}`,
  ];
  let foundRecords: MxLookupRecord[] = [];

  try {
    foundRecords = await dns.resolveMx(toLookupName(record.name));
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !("code" in error) ||
      (error.code !== "ENODATA" && error.code !== "ENOTFOUND")
    ) {
      throw error;
    }
  }

  const found = foundRecords.map(
    (mxRecord) => `${mxRecord.priority} ${normalizeDnsValue(mxRecord.exchange)}`
  );
  const ok = found.some((value) => expected.includes(value));
  const competingRecords =
    ok && record.purpose === "inbound_mx"
      ? foundRecords.filter(
          (entry) =>
            entry.priority <= (record.priority ?? 10) &&
            normalizeDnsValue(entry.exchange) !==
              normalizeDnsValue(record.value)
        )
      : [];

  let message = ok ? "MX record is present." : "MX record is missing.";
  if (competingRecords.length > 0) {
    message =
      "Another MX server has equal or higher preference and can receive mail for this domain.";
  }
  return {
    expected,
    found,
    message,
    ok: ok && competingRecords.length === 0,
    purpose: record.purpose,
    recordName: record.name,
  };
};

const checkTxtRecord = async (
  dns: MailDomainDnsLookup,
  record: MailDomainDnsRecord
): Promise<MailDomainCheck> => {
  const expected = [record.value.toLowerCase()];
  let found: string[] = [];

  try {
    const resolvedTxtRecords = await dns.resolveTxt(toLookupName(record.name));
    found = resolvedTxtRecords.map((chunks) => chunks.join("").toLowerCase());
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !("code" in error) ||
      (error.code !== "ENODATA" && error.code !== "ENOTFOUND")
    ) {
      throw error;
    }
  }

  let ok = false;
  let message = "TXT record is missing.";
  if (record.purpose === "dmarc") {
    ok = found.some(isValidDmarcRecord);
    message = ok
      ? "DMARC policy is present."
      : "DMARC is recommended but optional.";
  } else if (record.purpose === "mail_from_spf") {
    ok = found.some(isValidMailFromSpfRecord);
    message = ok ? "TXT record is present." : "TXT record is missing.";
  } else if (record.purpose === "ownership") {
    ok = found.some((value) => expected.includes(value));
    message = ok
      ? "Ownership TXT record is present."
      : "Ownership TXT record is missing.";
  } else {
    ok = found.some((value) => expected.includes(value));
    message = ok ? "TXT record is present." : "TXT record is missing.";
  }

  return {
    expected,
    found,
    message,
    ok,
    purpose: record.purpose,
    recordName: record.name,
  };
};

export const checkMailDomainDnsRecords = async (
  dns: MailDomainDnsLookup,
  records: MailDomainDnsRecord[]
): Promise<MailDomainCheck[]> =>
  await Promise.all(
    records.map(async (record) => {
      try {
        if (record.type === "CNAME") {
          return await checkCnameRecord(dns, record);
        }

        if (record.type === "MX") {
          return await checkMxRecord(dns, record);
        }

        return await checkTxtRecord(dns, record);
      } catch (error) {
        reportError(error, { boundary: "mail-domain-dns" });
        return {
          message: "This DNS record could not be checked. Try again.",
          ok: false,
          purpose: record.purpose,
          recordName: record.name,
          unavailable: true,
        };
      }
    })
  );

export const createSesIdentityCheck = (
  identity: GetEmailIdentityCommandOutput
): MailDomainCheck => {
  const verified =
    isSesIdentityVerified(identity) &&
    (serverEnv.QUIETER_SELF_HOST_MANAGED !== true ||
      identity.DkimAttributes?.SigningEnabled === true);
  const status = identity.DkimAttributes?.Status ?? "UNKNOWN";

  return {
    expected: [
      "VerifiedForSendingStatus=true",
      "DkimAttributes.Status=SUCCESS",
    ],
    found: [
      `VerifiedForSendingStatus=${String(identity.VerifiedForSendingStatus)}`,
      `DkimAttributes.Status=${status}`,
    ],
    message: verified
      ? "Sending identity is verified."
      : "Sending identity is not verified yet.",
    ok: verified,
    purpose: "ses_identity",
  };
};

export const createSesMailFromCheck = (
  identity: GetEmailIdentityCommandOutput,
  domain: string
): MailDomainCheck => {
  const status = identity.MailFromAttributes?.MailFromDomainStatus ?? "UNKNOWN";
  const ok =
    status === "SUCCESS" &&
    (serverEnv.QUIETER_SELF_HOST_MANAGED !== true ||
      identity.MailFromAttributes?.MailFromDomain === `bounce.${domain}`);

  return {
    expected: ["MailFromDomainStatus=SUCCESS"],
    found: [`MailFromDomainStatus=${status}`],
    message: ok
      ? "Custom MAIL FROM is verified."
      : "Custom MAIL FROM is not verified yet.",
    ok,
    purpose: "ses_mail_from",
  };
};
