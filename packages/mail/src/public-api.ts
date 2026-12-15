import { z } from "zod";

export const ACCOUNT_API_PATH = "/api/account";
export const AGENT_INBOXES_API_PATH = "/api/agent-inboxes";
export const API_COMPATIBILITY_DATE = "2026-10" as const;
export const API_VERSION_HEADER = "Quieter-Version" as const;

export const SEND_API_PATH = "/api/send" as const;
export const SEND_STATUS_API_PATH = "/api/send-status" as const;
export const MCP_API_PATH = "/api/mcp" as const;
export const SUPPRESSIONS_API_PATH = "/api/suppressions" as const;
export const MESSAGES_API_PATH = "/api/messages" as const;
export const OPEN_TRACKING_PATH_PREFIX = "/api/o" as const;

export const sendIdempotencyKeySchema = z.string().trim().min(1).max(255);

export const readApiBearerToken = (headers: Headers): string | undefined => {
  const authorization = headers.get("authorization")?.trim() ?? "";
  return /^Bearer +(?<key>\S+)$/iu.exec(authorization)?.groups?.key;
};

export const getAgentApiRoute = (
  pathname: string
): { kind: "mcp" } | { kind: "agent-inbox"; action: string } | null => {
  const path = pathname.replace(/\/+$/u, "");
  if (path === MCP_API_PATH) {
    return { kind: "mcp" };
  }
  const separator = path.lastIndexOf("/");
  if (path.slice(0, separator) === AGENT_INBOXES_API_PATH) {
    return { action: path.slice(separator + 1), kind: "agent-inbox" };
  }
  return null;
};

export type MailApiRoute =
  | { kind: "send" }
  | { kind: "send-status" }
  | { kind: "message"; messageId: string }
  | { kind: "suppressions" }
  | { kind: "open-marker"; token: string }
  | { kind: "openapi"; cache: "no-store" | "public" };

export const getMailApiRoute = (pathname: string): MailApiRoute | null => {
  const path = pathname.replace(/\/+$/u, "");
  switch (path) {
    case SEND_API_PATH: {
      return { kind: "send" };
    }
    case SEND_STATUS_API_PATH: {
      return { kind: "send-status" };
    }
    case SUPPRESSIONS_API_PATH: {
      return { kind: "suppressions" };
    }
    case "/api/openapi": {
      return { cache: "no-store", kind: "openapi" };
    }
    case "/openapi.json": {
      return { cache: "public", kind: "openapi" };
    }
    default: {
      break;
    }
  }

  const separator = path.lastIndexOf("/");
  const base = path.slice(0, separator);
  if (base !== MESSAGES_API_PATH && base !== OPEN_TRACKING_PATH_PREFIX) {
    return null;
  }

  try {
    const parameter = decodeURIComponent(path.slice(separator + 1));
    return base === MESSAGES_API_PATH
      ? { kind: "message", messageId: parameter }
      : { kind: "open-marker", token: parameter };
  } catch {
    return null;
  }
};

export const rejectApiCompatibility = (headers: Headers): Response | null => {
  const sent = headers.get(API_VERSION_HEADER)?.trim() ?? "";
  if (sent === API_COMPATIBILITY_DATE) {
    return null;
  }

  return Response.json(
    {
      code: "invalid_version",
      error: `Send the ${API_VERSION_HEADER} header set to ${API_COMPATIBILITY_DATE}.`,
    },
    {
      headers: { [API_VERSION_HEADER]: API_COMPATIBILITY_DATE },
      status: 400,
    }
  );
};

export const publicMailApiErrorSchema = z.object({
  code: z.enum([
    "api_access_inactive",
    "idempotency_conflict",
    "invalid_api_key",
    "invalid_message",
    "invalid_version",
    "method_not_allowed",
    "not_found",
    "payload_too_large",
    "rate_limited",
    "recipient_suppressed",
    "request_failed",
    "send_forbidden",
    "send_rejected",
    "send_uncertain",
    "sender_domain_unverified",
  ]),
  error: z.string(),
  idempotencyKey: sendIdempotencyKeySchema.optional(),
  issues: z.looseObject({}).optional(),
  recipient: z.string().optional(),
});

export const stampApiCompatibility = (response: Response): Response => {
  const headers = new Headers(response.headers);
  headers.set(API_VERSION_HEADER, API_COMPATIBILITY_DATE);
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};
