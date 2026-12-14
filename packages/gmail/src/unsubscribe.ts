import { serverEnv } from "@quieter/env/server";
import { decodeMimeHeaderValue } from "@quieter/mail/message-content";
import type { MessageHeader } from "@quieter/mail/messages";
import { parsePublicHttpsEndpoint } from "@quieter/mail/public-endpoint";
import {
  getUnsubscribeKey,
  ONE_CLICK_UNSUBSCRIBE_PATTERN,
} from "@quieter/mail/unsubscribe";

declare const Cloudflare: { compatibilityFlags: Record<string, boolean> };

const parseTags = (parts: string[]): Map<string, string> | undefined => {
  const tags = new Map<string, string>();
  for (const part of parts) {
    if (!part.trim()) {
      continue;
    }
    const separator = part.indexOf("=");
    const name = part.slice(0, separator).trim();
    if (separator < 1 || tags.has(name)) {
      return undefined;
    }
    tags.set(name, part.slice(separator + 1).trim());
  }
  return tags;
};

const gmailResults = (value: string): string[] => {
  // Keep semicolons inside comments and quoted values out of the result list.
  let cleaned = "";
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const char of value.replaceAll(/\r?\n[ \t]+/gu, " ")) {
    if (escaped) {
      escaped = false;
    } else if (char === "\\" && (quoted || depth > 0)) {
      escaped = true;
    } else if (depth === 0 && char === '"') {
      quoted = !quoted;
    } else if (quoted) {
      cleaned += /[a-zA-Z0-9+/@._=-]/u.test(char) ? char : "?";
    } else if (char === "(") {
      depth += 1;
      cleaned += " ";
    } else if (char === ")") {
      if (depth === 0) {
        return [];
      }
      depth -= 1;
    } else if (depth === 0) {
      cleaned += char;
    }
  }
  if (depth !== 0 || quoted || escaped) {
    return [];
  }
  const [server, ...results] = cleaned.split(";");
  return server.trim().toLowerCase() === "mx.google.com" ? results : [];
};

const hasAuthenticatedUnsubscribe = (
  headers: readonly MessageHeader[]
): boolean => {
  // Gmail prepends its own result to incoming mail. Never trust a later pass.
  const authentication = headers.find(
    ({ name }) => name.toLowerCase() === "authentication-results"
  );
  if (!authentication) {
    return false;
  }
  const signatures = headers
    .filter(({ name }) => name.toLowerCase() === "dkim-signature")
    .map(({ value }) => parseTags(value.split(";")));

  return gmailResults(authentication.value).some((result) => {
    const [method, ...properties] = result.trim().split(/\s+/u);
    if (method.toLowerCase() !== "dkim=pass") {
      return false;
    }
    const tags = parseTags(properties);
    const prefix = tags?.get("header.b");
    const selector = tags?.get("header.s")?.toLowerCase();
    const domain = tags?.get("header.d")?.toLowerCase();
    const identity = tags?.get("header.i")?.toLowerCase();
    const identityDomain = identity?.split("@").at(1);
    if (
      !prefix ||
      !/^[a-zA-Z0-9+/]+={0,2}$/u.test(prefix) ||
      !selector ||
      !(domain || identity)
    ) {
      return false;
    }

    // A second signature can copy Gmail's abbreviated b= value.
    const matches = signatures.filter(
      (signature) =>
        signature?.get("b")?.replaceAll(/\s/gu, "").startsWith(prefix) === true
    );
    const [signature] = matches;
    const signer = signature?.get("d")?.toLowerCase();
    if (
      matches.length !== 1 ||
      !signer ||
      signature?.get("s")?.toLowerCase() !== selector ||
      (domain !== undefined && domain !== signer) ||
      (identity !== undefined &&
        identityDomain !== signer &&
        identityDomain?.endsWith(`.${signer}`) !== true)
    ) {
      return false;
    }

    const signed = signature
      .get("h")
      ?.toLowerCase()
      .split(/\s*:\s*/u);
    return (
      signed?.includes("list-unsubscribe") === true &&
      signed.includes("list-unsubscribe-post")
    );
  });
};

export const resolveGmailUnsubscribe = (headers: readonly MessageHeader[]) => {
  const lists = headers.filter(
    (header) => header.name.toLowerCase() === "list-unsubscribe"
  );
  const posts = headers.filter(
    (header) => header.name.toLowerCase() === "list-unsubscribe-post"
  );
  // Mail relays sometimes fold long URLs inside the angle brackets (RFC 2369).
  const list = lists[0]?.value.replaceAll(/<https?:[^<>]*>/giu, (link) =>
    link.replaceAll(/[ \t\r\n]/gu, "")
  );
  const normalized = decodeMimeHeaderValue(list)?.trim();
  const advertised = posts.some((header) =>
    ONE_CLICK_UNSUBSCRIBE_PATTERN.test(header.value)
  );
  let webTargets = 0;
  let mailto: string | undefined;
  let url: string | undefined;

  for (const candidate of normalized
    ?.match(/<[^>]+>|[^,]+/gu)
    ?.map((entry) => entry.trim().replaceAll(/^<|>$/gu, "").trim())
    .filter(Boolean) ?? []) {
    const normalizedCandidate = candidate.toLowerCase();
    if (
      !normalizedCandidate.startsWith("mailto:") &&
      !normalizedCandidate.startsWith("http://") &&
      !normalizedCandidate.startsWith("https://")
    ) {
      continue;
    }

    try {
      const parsedUrl = new URL(candidate);

      if (mailto === undefined && parsedUrl.protocol === "mailto:") {
        const pathname = decodeURIComponent(parsedUrl.pathname).trim();
        const queryTo = parsedUrl.searchParams.get("to")?.trim();

        if (pathname !== "" || (queryTo !== undefined && queryTo !== "")) {
          mailto = candidate;
        }
      }

      if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
        webTargets += 1;
        url ??= candidate;
      }
    } catch {
      continue;
    }
  }

  const key = getUnsubscribeKey(headers);
  const oneClickUrl =
    advertised &&
    key !== undefined &&
    posts.length === 1 &&
    lists.length === 1 &&
    webTargets === 1 &&
    url &&
    list?.includes(`<${url}>`) &&
    hasAuthenticatedUnsubscribe(headers)
      ? parsePublicHttpsEndpoint(url)
      : undefined;

  const canPost =
    serverEnv.QUIETER_DEPLOYMENT_ENV === "production" &&
    globalThis.navigator?.userAgent === "Cloudflare-Workers" &&
    Cloudflare.compatibilityFlags.global_fetch_strictly_public;
  return {
    key,
    mailto,
    oneClickUrl: canPost ? oneClickUrl : undefined,
    url: oneClickUrl ? undefined : url,
  };
};

export const getGmailUnsubscribeFields = (
  headers: readonly MessageHeader[]
) => {
  const { key, mailto, oneClickUrl, url } = resolveGmailUnsubscribe(headers);
  return {
    unsubscribeKey: key,
    unsubscribeMailto: mailto,
    unsubscribeOneClick: oneClickUrl !== undefined,
    unsubscribeUrl: url,
  };
};
