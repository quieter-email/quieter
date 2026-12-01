import { z } from "zod";

import { getMailAddressKey } from "./schema";

export const formatMailSender = (sender: {
  address: string;
  name: string;
}): string => {
  const name = sender.name.replaceAll(/[\r\n]/gu, " ").trim();
  if (name.length === 0) {
    return sender.address;
  }
  return `"${name.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}" <${sender.address}>`;
};

export const resolveMailSender = (
  mailbox: { displayName: string | null; emailAddress: string },
  senderName?: string,
  address = mailbox.emailAddress
): { address: string; name: string } => {
  const name =
    senderName?.trim() ||
    mailbox.displayName?.trim() ||
    (address.startsWith("*@")
      ? ""
      : address.slice(0, address.lastIndexOf("@")));
  return {
    address,
    name: name.replaceAll(/[\r\n]/gu, " "),
  };
};

export const pickReplySenderAddress = (input: {
  senderDomain: string;
  mailboxAddress: string;
  to: string[];
  cc: string[];
  from: string;
  deliveredTo: string[];
}): string => {
  const domain = input.senderDomain.toLowerCase();
  for (const value of [
    ...input.deliveredTo,
    ...input.to,
    ...input.cc,
    input.from,
  ]) {
    const address = getMailAddressKey(value);
    if (
      address.endsWith(`@${domain}`) &&
      !address.includes("*") &&
      z.email().safeParse(address).success
    ) {
      return address;
    }
  }
  return input.mailboxAddress.startsWith("*@") ? "" : input.mailboxAddress;
};
