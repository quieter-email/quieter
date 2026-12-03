import type { createBimiResolver } from "./bimi";
import { extractMailAddress } from "./compose/schema";

const EMAIL_ADDRESS_PATTERN =
  /(?<email>[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+)/iu;
export type SenderAvatarUrls = {
  light: string;
  dark: string;
};

export type SenderAvatarHeader = {
  name: string;
  value: string;
};

let bimiResolver: ReturnType<typeof createBimiResolver> | null = null;

/**
 * BIMI records are XML, so resolving them costs an XML parser in every bundle that
 * imports this module — including handlers that never render an avatar. The parser is
 * loaded on the first resolve instead of at module scope.
 */
const getBimiResolver = async () => {
  const { createBimiResolver: create } = await import("./bimi");
  bimiResolver ??= create();
  return bimiResolver;
};

export const extractSenderEmail = (
  value: string | undefined
): string | undefined => {
  const normalized = value?.trim();
  if (normalized === undefined || normalized.length === 0) {
    return undefined;
  }

  const match = EMAIL_ADDRESS_PATTERN.exec(extractMailAddress(normalized));
  return match?.groups?.email?.trim().toLowerCase();
};

export const extractDomainFromSender = (
  value: string | undefined
): string | undefined => {
  const email = extractSenderEmail(value);
  if (email === undefined) {
    return undefined;
  }

  const atIndex = email.lastIndexOf("@");
  if (atIndex <= 0 || atIndex === email.length - 1) {
    return undefined;
  }
  return email.slice(atIndex + 1);
};

export const getSenderAvatarUrls = async (
  sender: string | undefined,
  opts?: { headers?: readonly SenderAvatarHeader[] }
): Promise<SenderAvatarUrls | undefined> => {
  const domain = extractDomainFromSender(sender);
  if (domain === undefined) {
    return undefined;
  }

  const resolver = await getBimiResolver();
  const bimiUrl = await resolver.resolve({
    domain,
    headers: opts?.headers ?? [],
  });
  if (bimiUrl !== undefined) {
    return { dark: bimiUrl, light: bimiUrl };
  }
  return undefined;
};
