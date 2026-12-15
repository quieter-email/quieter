import { getMailAddressKey } from "./compose/schema";
import type { MessageHeader } from "./messages";

export const readAuthenticationResults = (
  headers: readonly MessageHeader[],
  serverName: string
): string[] => {
  // The receiving server prepends its own result. Never trust a later pass.
  const authentication = headers.find(
    ({ name }) => name.toLowerCase() === "authentication-results"
  );
  if (!authentication) {
    return [];
  }
  const { value } = authentication;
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
  return server.trim().toLowerCase() === serverName ? results : [];
};

export const hasAuthenticatedFrom = (
  from: string | undefined,
  headers: readonly MessageHeader[],
  serverName: string
): boolean => {
  if (
    !from ||
    headers.filter(({ name }) => name.toLowerCase() === "from").length !== 1
  ) {
    return false;
  }
  const address = getMailAddressKey(from);
  const domain = address.split("@").at(-1);
  const results = readAuthenticationResults(headers, serverName);
  const result = results.find((entry) => /^\s*dmarc=/iu.test(entry));
  if (!result || !/^\s*dmarc=pass\s/iu.test(result)) {
    return false;
  }
  const authenticated = /\sheader\.from=(?<from>[^\s]+)/iu
    .exec(result)
    ?.groups?.from?.toLowerCase();
  return authenticated === domain || authenticated === address;
};
