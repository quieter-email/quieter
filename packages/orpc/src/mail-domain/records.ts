import { randomBytes } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type {
  MailDomainCheckResult,
  MailDomainDnsRecord,
  MailDomainMode,
  MailDomainStatus,
} from "@quieter/database/schema";

export type MailDomainCheck = MailDomainCheckResult["checks"][number];

const MAIL_FROM_PREFIX = "bounce";
const OWNERSHIP_RECORD_PREFIX = "quieter-domain-verification=";
export const DMARC_RECORD_PREFIX = "v=DMARC1; p=quarantine";

export const normalizeMailDomain = (input: string) => {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new ORPCError("BAD_REQUEST", { message: "Domain is required." });
  }

  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let hostname: string;
  try {
    ({ hostname } = new URL(withProtocol));
  } catch {
    throw new ORPCError("BAD_REQUEST", { message: "Enter a valid domain." });
  }

  const domain = hostname.toLowerCase().replace(/\.$/u, "");
  const labels = domain.split(".");
  const valid =
    domain.length <= 253 &&
    labels.length >= 2 &&
    labels.every(
      (label) =>
        label.length >= 1 &&
        label.length <= 63 &&
        /^[a-z0-9-]+$/u.test(label) &&
        !label.startsWith("-") &&
        !label.endsWith("-")
    ) &&
    /^[a-z]{2,}$/u.test(labels.at(-1) ?? "");
  if (!valid) {
    throw new ORPCError("BAD_REQUEST", { message: "Enter a valid domain." });
  }
  return domain;
};

export const createMailDomainOwnershipToken = () =>
  randomBytes(24).toString("base64url");

export const createMailDomainOwnershipRecord = (
  domain: string,
  token = createMailDomainOwnershipToken()
): MailDomainDnsRecord => ({
  name: `_quieter-verify.${domain}`,
  purpose: "ownership",
  required: true,
  type: "TXT",
  value: `${OWNERSHIP_RECORD_PREFIX}${token}`,
});

export const createMailDomainInboundRecord = (
  domain: string,
  region: string
): MailDomainDnsRecord => ({
  name: domain,
  priority: 10,
  purpose: "inbound_mx",
  required: true,
  type: "MX",
  value: `inbound-smtp.${region}.amazonaws.com`,
});

export const createMailDomainDnsRecords = (input: {
  dkimHostedZone?: string;
  dkimTokens: string[];
  domain: string;
  mode: MailDomainMode;
  ownershipToken: string;
  region: string;
}): MailDomainDnsRecord[] => {
  const mailFromDomain = `${MAIL_FROM_PREFIX}.${input.domain}`;
  return [
    createMailDomainOwnershipRecord(input.domain, input.ownershipToken),
    ...input.dkimTokens.map((token) => ({
      name: `${token}._domainkey.${input.domain}`,
      purpose: "dkim" as const,
      required: true as const,
      type: "CNAME" as const,
      value: `${token}.${input.dkimHostedZone || "dkim.amazonses.com"}`,
    })),
    {
      name: mailFromDomain,
      priority: 10,
      purpose: "mail_from_mx",
      required: true,
      type: "MX",
      value: `feedback-smtp.${input.region}.amazonses.com`,
    },
    {
      name: mailFromDomain,
      purpose: "mail_from_spf",
      required: true,
      type: "TXT",
      value: "v=spf1 include:amazonses.com -all",
    },
    ...(input.mode === "send_and_receive"
      ? [createMailDomainInboundRecord(input.domain, input.region)]
      : []),
    {
      name: `_dmarc.${input.domain}`,
      purpose: "dmarc",
      required: false,
      type: "TXT",
      value: DMARC_RECORD_PREFIX,
    },
  ];
};

export const normalizeMailDomainDnsRecords = (records: MailDomainDnsRecord[]) =>
  records.map((record) =>
    record.purpose === "dmarc"
      ? {
          ...record,
          required: false,
          value: DMARC_RECORD_PREFIX,
        }
      : record
  );

export const getMailDomainOwnershipToken = (records: MailDomainDnsRecord[]) => {
  const record = records.find(
    (candidate) =>
      candidate.purpose === "ownership" &&
      candidate.value.startsWith(OWNERSHIP_RECORD_PREFIX)
  );
  return record?.value.slice(OWNERSHIP_RECORD_PREFIX.length) ?? null;
};

export const evaluateMailDomainDns = (
  checks: MailDomainCheck[],
  previous: { ownershipVerified: boolean; outboundStatus: MailDomainStatus }
) => {
  const ownershipVerified =
    previous.ownershipVerified ||
    checks.some((check) => check.purpose === "ownership" && check.ok);
  const outboundChecks = checks.filter(
    (check) =>
      check.purpose === "dkim" ||
      check.purpose === "mail_from_mx" ||
      check.purpose === "mail_from_spf"
  );
  let { outboundStatus } = previous;
  if (
    !ownershipVerified ||
    outboundChecks.length === 0 ||
    outboundChecks.some((check) => !check.ok && check.unavailable !== true)
  ) {
    outboundStatus = "failed";
  } else if (outboundChecks.every((check) => check.ok)) {
    outboundStatus = "verified";
  }
  const inboundMx = checks.find((check) => check.purpose === "inbound_mx");
  return {
    inboundReady: ownershipVerified && inboundMx?.ok === true,
    outboundStatus,
    ownershipVerified,
  };
};
