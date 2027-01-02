import { spawnSync } from "node:child_process";
import { createPrivateKey, randomUUID, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type {
  SelfHostDeployment,
  selfHostCredentials,
} from "@quieter/env/self-host";
import { z } from "zod";

type Credentials = ReturnType<typeof selfHostCredentials>;
type Managed = NonNullable<SelfHostDeployment["managed"]>;

const aws = (
  args: string[],
  region: string,
  environment = process.env
): unknown => {
  const result = spawnSync(
    "aws",
    [...args, "--region", region, "--output", "json", "--no-cli-pager"],
    {
      encoding: "utf-8",
      env: environment,
      timeout: 45_000,
    }
  );
  if (result.status !== 0) {
    throw new Error(
      `Could not run ${args[0]} ${args[1]} in ${region}. Check credentials and permissions.`
    );
  }
  return result.stdout.trim() ? JSON.parse(result.stdout) : {};
};

const checkStorage = (
  config: SelfHostDeployment,
  managed: Managed,
  credentials: Credentials
) => {
  const environment = {
    AWS_ACCESS_KEY_ID: credentials.R2_ACCESS_KEY_ID,
    AWS_EC2_METADATA_DISABLED: "true",
    AWS_REQUEST_CHECKSUM_CALCULATION: "when_required",
    AWS_SECRET_ACCESS_KEY: credentials.R2_SECRET_ACCESS_KEY,
    PATH: process.env.PATH,
  };
  const { bucket } = managed;
  const r2 = (command: string, ...args: string[]) =>
    aws(
      [
        "s3api",
        command,
        "--endpoint-url",
        `https://${config.accountId}.r2.cloudflarestorage.com`,
        "--bucket",
        bucket,
        ...args,
      ],
      "auto",
      environment
    );
  r2("head-bucket");
  if (config.action !== "deploy") {
    return;
  }
  const directory = mkdtempSync(path.join(tmpdir(), "quieter-r2-"));
  const id = randomUUID();
  const key = `installation-check/${id}`;
  try {
    const source = path.join(directory, "source");
    const result = path.join(directory, "result");
    writeFileSync(source, id, { mode: 0o600 });
    r2("put-object", "--key", key, "--body", source, "--if-none-match", "*");
    try {
      r2("get-object", "--key", key, result);
      if (readFileSync(result, "utf-8") !== id) {
        throw new Error("The raw mail storage read-back failed.");
      }
    } finally {
      r2("delete-object", "--key", key);
    }
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

export const checkManagedMail = (
  config: SelfHostDeployment,
  managed: Managed,
  credentials: Credentials,
  installed: boolean
) => {
  const { accountId, region, imapDomain } = managed;
  if (imapDomain) {
    try {
      const cert = new X509Certificate(
        Buffer.from(credentials.SELF_HOST_IMAP_CERT_BASE64 ?? "", "base64")
      );
      const key = createPrivateKey(
        Buffer.from(credentials.SELF_HOST_IMAP_KEY_BASE64 ?? "", "base64")
      );
      if (
        !cert.checkHost(imapDomain, { subject: "never" }) ||
        !cert.checkPrivateKey(key) ||
        cert.validFromDate.getTime() > Date.now() ||
        cert.validToDate.getTime() < Date.now() + 7 * 86_400_000
      ) {
        throw new Error("Unusable IMAP certificate.");
      }
    } catch {
      throw new Error(
        "Use a matching unencrypted IMAP TLS key and certificate valid for the hostname for at least seven more days."
      );
    }
  }
  z.object({ Account: z.literal(accountId) }).parse(
    aws(["sts", "get-caller-identity"], region)
  );
  const account = z
    .object({
      EnforcementStatus: z.string(),
      ProductionAccessEnabled: z.boolean(),
      SendQuota: z.object({
        Max24HourSend: z.number().positive(),
        MaxSendRate: z.number().positive(),
      }),
      SendingEnabled: z.boolean(),
    })
    .parse(aws(["sesv2", "get-account"], region));
  if (
    !account.SendingEnabled ||
    !account.ProductionAccessEnabled ||
    account.EnforcementStatus !== "HEALTHY"
  ) {
    throw new Error(
      "Managed mail requires a healthy SES account with sending enabled and production access in the selected region."
    );
  }
  const active = z
    .object({
      Metadata: z.object({ Name: z.string() }).optional(),
      Rules: z.array(z.unknown()).default([]),
    })
    .parse(aws(["ses", "describe-active-receipt-rule-set"], region));
  const ruleSet = `${config.prefix}-mail`;
  const sets = z
    .object({ RuleSets: z.array(z.object({ Name: z.string() })) })
    .parse(aws(["ses", "list-receipt-rule-sets"], region));
  if (sets.RuleSets.some((item) => item.Name === ruleSet) !== installed) {
    throw new Error(
      "SES rule set ownership mismatch. Restore the installed configuration or use a clean target."
    );
  }
  const identities = z
    .object({
      EmailIdentities: z.array(
        z.object({
          SendingEnabled: z.boolean().optional(),
          VerificationStatus: z.string().optional(),
        })
      ),
    })
    .parse(aws(["sesv2", "list-email-identities"], region));
  const verified = identities.EmailIdentities.filter(
    (item) =>
      item.SendingEnabled === true && item.VerificationStatus === "SUCCESS"
  );
  process.stdout.write(
    `${[
      `AWS account ${accountId} in ${region}. SES allows ${account.SendQuota.Max24HourSend} sends per day. ${verified.length} verified sending identities in the region. Verify each sender in settings before use.`,
      `Active SES rule set: ${active.Metadata?.Name ?? "none"} (${active.Rules.length} rules). Installation rule set: ${ruleSet}. This release never switches receipt rule sets or changes MX records.`,
      `Check private R2 bucket ${managed.bucket}. Deploy creates or updates S3, SNS, SQS, Lambda, SES feedback, alarms, Workers, Durable Objects and repair queues.`,
      `API https://${managed.apiDomain}, updates ${managed.liveDomain}, dispatch ${managed.dispatchDomain}.`,
      imapDomain
        ? `IMAP ${imapDomain}:993 adds an AWS VPC, load balancer and two always-on tasks.`
        : "IMAP disabled.",
    ].join("\n")}\n`
  );
  checkStorage(config, managed, credentials);
};
