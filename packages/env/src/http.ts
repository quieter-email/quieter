export const prefersMarkdown = (request: Request) => {
  const accept = request.headers.get("accept")?.toLowerCase();
  if (accept === undefined || !accept.includes("text/markdown")) {
    return false;
  }
  const weights = new Map<string, number>();
  for (const entry of accept.split(",")) {
    const [type, ...parameters] = entry.split(";").map((part) => part.trim());
    if (!["text/markdown", "text/html", "text/*", "*/*"].includes(type)) {
      continue;
    }
    const quality = parameters.find((part) => part.startsWith("q="));
    const weight = quality === undefined ? 1 : Number(quality.slice(2));
    if (weight >= 0 && weight <= 1) {
      weights.set(type, Math.max(weights.get(type) ?? 0, weight));
    }
  }
  const markdown = weights.get("text/markdown") ?? 0;
  const html =
    weights.get("text/html") ??
    weights.get("text/*") ??
    weights.get("*/*") ??
    0;
  return markdown > 0 && markdown >= html;
};

export const withDocumentSecurityHeaders = (
  response: Response,
  localUpdatesUrl?: string
) => {
  const headers = new Headers(response.headers);
  const connections = ["'self'", "https:", "wss:"];
  if (localUpdatesUrl) {
    const liveUrl = new URL(localUpdatesUrl);
    if (
      liveUrl.protocol === "ws:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(liveUrl.hostname)
    ) {
      connections.push(liveUrl.origin);
    }
  }
  headers.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "base-uri 'self'",
      `connect-src ${connections.join(" ")}`,
      "font-src 'self' data: https:",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "img-src 'self' data: blob: https:",
      "object-src 'none'",
      // PostHog serves its browser bundle (and its lazily loaded add-ons) from
      // the regional assets host, so 'self' alone silently blocks analytics.
      "script-src 'self' 'unsafe-inline' https://eu-assets.i.posthog.com https://us-assets.i.posthog.com",
      "style-src 'self' 'unsafe-inline' https:",
    ].join("; ")
  );
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(self), geolocation=()"
  );
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

export class LimitedJsonRequestError extends Error {
  readonly status: 400 | 413;
  readonly kind: "too_large" | "invalid_encoding" | "invalid_json";

  constructor(kind: LimitedJsonRequestError["kind"], options?: ErrorOptions) {
    super(
      kind === "too_large"
        ? "Request body too large."
        : "Invalid JSON request body.",
      options
    );
    this.name = "LimitedJsonRequestError";
    this.kind = kind;
    this.status = kind === "too_large" ? 413 : 400;
  }
}

const readLimitedChunks = async (
  request: Pick<Request, "headers" | "body">,
  maxBytes: number
) => {
  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength !== null &&
    /^\d+$/u.test(declaredLength) &&
    Number(declaredLength) > maxBytes
  ) {
    throw new LimitedJsonRequestError("too_large");
  }

  if (request.body === null) {
    throw new LimitedJsonRequestError("invalid_json");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      // A request stream must be read serially; parallel reads are invalid.
      const read = await reader.read();
      if (read.done) {
        break;
      }
      const value: unknown = read.value;
      if (!(value instanceof Uint8Array)) {
        throw new LimitedJsonRequestError("invalid_encoding");
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new LimitedJsonRequestError("too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return chunks;
};

/** The same request with its body already read, or a rejection when it is too large. */
export const limitRequestBody = async (request: Request, maxBytes: number) => {
  if (request.body === null) {
    return request;
  }
  const chunks = await readLimitedChunks(request, maxBytes);
  const body = new Uint8Array(
    chunks.reduce((total, chunk) => total + chunk.byteLength, 0)
  );
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Request(request.url, {
    body,
    headers: request.headers,
    method: request.method,
    signal: request.signal,
  });
};

export const readLimitedJsonRequest = async (
  request: Pick<Request, "headers" | "body">,
  maxBytes: number
): Promise<unknown> => {
  const chunks = await readLimitedChunks(request, maxBytes);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let text = "";
  try {
    for (const chunk of chunks) {
      text += decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new LimitedJsonRequestError(
      error instanceof SyntaxError ? "invalid_json" : "invalid_encoding",
      {
        cause: error,
      }
    );
  }
};
