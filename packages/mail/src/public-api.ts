export const API_COMPATIBILITY_DATE = "2026-10" as const;
export const API_VERSION_HEADER = "Quieter-Version" as const;

export const SEND_API_PATH = "/api/send" as const;
export const MCP_API_PATH = "/api/mcp" as const;
export const SUPPRESSIONS_API_PATH = "/api/suppressions" as const;
export const MESSAGES_API_PATH = "/api/messages" as const;
export const OPEN_TRACKING_PATH_PREFIX = "/api/o" as const;

export type MailApiRoute =
  | { kind: "send" }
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
      error: `Send the ${API_VERSION_HEADER} header set to ${API_COMPATIBILITY_DATE}.`,
    },
    {
      headers: { [API_VERSION_HEADER]: API_COMPATIBILITY_DATE },
      status: 400,
    }
  );
};

export const stampApiCompatibility = (response: Response): Response => {
  const headers = new Headers(response.headers);
  headers.set(API_VERSION_HEADER, API_COMPATIBILITY_DATE);
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};
