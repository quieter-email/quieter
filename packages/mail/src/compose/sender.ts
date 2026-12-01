import { z } from "zod";

import { getMailAddressKey } from "./schema";

export const composeSenderAddressSchema = z
  .email()
  .max(254)
  .refine((address) => !address.includes("*"));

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
  isOutbound: boolean;
}): string => {
  const domain = input.senderDomain.toLowerCase();
  let addresses = input.deliveredTo;
  if (input.isOutbound) {
    addresses = [input.from];
  } else if (addresses.length === 0) {
    addresses = [...input.to, ...input.cc];
  }
  const matches = [...new Set(addresses.map(getMailAddressKey))].filter(
    (address) =>
      address.endsWith(`@${domain}`) &&
      composeSenderAddressSchema.safeParse(address).success
  );
  const fallback = input.mailboxAddress.startsWith("*@")
    ? ""
    : input.mailboxAddress;
  return input.isOutbound ||
    input.deliveredTo.length > 0 ||
    matches.length === 1
    ? (matches[0] ?? fallback)
    : fallback;
};
