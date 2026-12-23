import { serverEnv } from "@quieter/env/server";
import { z } from "zod";

import { splitMailAddressList } from "./compose/schema";
import { parseSendSender } from "./send";

export const STAGING_RECIPIENT_ERROR =
  "Staging can only send mail to approved test addresses.";

const STAGING_MAIL_DOMAIN = "staging.quieter.email";
const STAGING_MAIL_REGION = "eu-west-1";

// Staging shares an AWS account with production, so it may only manage its own
// domains in its own region.
export const isMailDomainAllowed = (domain: string): boolean =>
  serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" ||
  domain === STAGING_MAIL_DOMAIN ||
  domain.endsWith(`.${STAGING_MAIL_DOMAIN}`);

export const isMailRegionAllowed = (region: string): boolean =>
  serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" ||
  region === STAGING_MAIL_REGION;

export class StagingRecipientError extends Error {
  readonly status = 403;

  constructor() {
    super(STAGING_RECIPIENT_ERROR);
    this.name = "StagingRecipientError";
  }
}

export const areMailRecipientsAllowed = (
  recipients: readonly string[]
): boolean => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging") {
    return true;
  }
  const allowed = new Set(
    serverEnv.QUIETER_STAGING_RECIPIENTS?.split(",").map((address) =>
      address.trim().toLowerCase()
    )
  );
  const email = z.email();
  return (
    recipients.length > 0 &&
    recipients.every(
      (address) =>
        !address.includes("*") &&
        email.safeParse(address).success &&
        allowed.has(address.toLowerCase())
    )
  );
};

// Gmail delivers to the MIME recipients. SES also has a separate envelope for Bcc.
export const areRawMailRecipientsAllowed = (raw: Uint8Array): boolean => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging") {
    return true;
  }
  const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const end = bytes.indexOf("\r\n\r\n");
  if (end === -1) {
    return false;
  }
  const rawHeaders = bytes.toString("latin1", 0, end);
  if (/\r\n[ \t]+(?:resent-)?(?:to|cc|bcc)[ \t]*:/iu.test(rawHeaders)) {
    return false;
  }
  const headers = rawHeaders.replaceAll(/\r\n[ \t]+/gu, " ");
  const recipients: string[] = [];
  const seen = new Set<string>();
  for (const line of headers.split("\r\n")) {
    const header =
      /^(?<name>[!#$%&'*+.^_`|~0-9A-Za-z-]+):(?<value>[\t -~]*)$/u.exec(
        line
      )?.groups;
    if (!header?.name) {
      return false;
    }
    const name = header.name.toLowerCase();
    if (name.startsWith("resent-")) {
      return false;
    }
    if (name !== "to" && name !== "cc" && name !== "bcc") {
      continue;
    }
    const addresses = splitMailAddressList(header.value);
    if (seen.has(name) || addresses.length === 0) {
      return false;
    }
    seen.add(name);
    for (const address of addresses) {
      const parsed = parseSendSender(address);
      // Only a fully quoted display name may contain a second @. The
      // sender parser separately checks the angle address and mailbox count.
      if (
        !parsed ||
        (address.indexOf("@") !== address.lastIndexOf("@") &&
          !address.startsWith('"'))
      ) {
        return false;
      }
      recipients.push(parsed.address);
    }
  }
  return areMailRecipientsAllowed(recipients);
};
