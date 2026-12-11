import { once } from "node:events";
import { connect } from "node:tls";
import type { TLSSocket } from "node:tls";

const DEFAULT_IMAP_TLS_PORT = 993;
const SOCKET_TIMEOUT_MS = 5000;
const PROBE_DEADLINE_MS = 10_000;
const LOGOUT_WAIT_MS = 2000;
const MAX_RESPONSE_BYTES = 8192;
const MAX_RESPONSE_LINES = 16;

const parseTarget = (
  rawHost: string | undefined,
  rawPort: string | undefined
) => {
  const host = rawHost?.trim() ?? "";
  if (
    host === "" ||
    host.includes("://") ||
    /\s|\//u.test(host) ||
    new URL(`https://${host}`).hostname !== host
  ) {
    throw new Error("IMAP TLS probe requires a DNS hostname without a port.");
  }
  if (rawPort === undefined) {
    return { host, port: DEFAULT_IMAP_TLS_PORT };
  }
  if (!/^[1-9]\d{0,4}$/u.test(rawPort)) {
    throw new Error("IMAP TLS probe port must be between 1 and 65535.");
  }
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("IMAP TLS probe port must be between 1 and 65535.");
  }
  return { host, port };
};

const createLineReader = (socket: TLSSocket) => {
  const iterator = socket[Symbol.asyncIterator]();
  const queuedLines: string[] = [];
  let pending = "";
  let totalBytes = 0;

  return async () => {
    while (queuedLines.length === 0) {
      const next = await iterator.next();
      if (next.done === true) {
        throw new Error("IMAP TLS connection closed before expected response.");
      }
      const chunk = Buffer.isBuffer(next.value)
        ? next.value
        : Buffer.from(String(next.value), "utf-8");
      totalBytes += chunk.length;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        throw new Error("IMAP TLS probe exceeded response size limit.");
      }
      pending += chunk.toString("utf-8");
      let newline = pending.indexOf("\r\n");
      while (newline !== -1) {
        queuedLines.push(pending.slice(0, newline));
        pending = pending.slice(newline + 2);
        newline = pending.indexOf("\r\n");
      }
    }
    const line = queuedLines.shift();
    if (line === undefined) {
      throw new Error("IMAP TLS probe lost buffered response line.");
    }
    return line;
  };
};

const { host, port } = parseTarget(process.argv[2], process.argv[3]);
const socket = connect({
  host,
  minVersion: "TLSv1.2",
  port,
  rejectUnauthorized: true,
  servername: host,
  timeout: SOCKET_TIMEOUT_MS,
});
socket.once("timeout", () => {
  socket.destroy(new Error("IMAP TLS probe socket timed out."));
});
const deadlineTimer = setTimeout(() => {
  socket.destroy(new Error("IMAP TLS probe timed out."));
}, PROBE_DEADLINE_MS);
let logoutTimer: ReturnType<typeof setTimeout> | undefined;

try {
  await once(socket, "secureConnect");
  if (!socket.authorized) {
    throw new Error("IMAP TLS certificate was not trusted.");
  }
  const protocol = socket.getProtocol();
  if (protocol !== "TLSv1.2" && protocol !== "TLSv1.3") {
    throw new Error(`Unexpected IMAP TLS protocol: ${protocol ?? "none"}.`);
  }

  const readLine = createLineReader(socket);
  const greeting = await readLine();
  if (!/^\* OK(?:\s|$)/u.test(greeting)) {
    throw new Error("IMAP server did not return an OK greeting.");
  }

  let hasImap4Rev1 = /\bIMAP4rev1\b/u.test(greeting);
  socket.write("a1 CAPABILITY\r\n");
  let capabilityDone = false;
  for (let count = 0; count < MAX_RESPONSE_LINES; count += 1) {
    const line = await readLine();
    if (/^\* CAPABILITY(?:\s|$)/u.test(line) && /\bIMAP4rev1\b/u.test(line)) {
      hasImap4Rev1 = true;
    }
    if (/^a1 OK(?:\s|$)/u.test(line)) {
      capabilityDone = true;
      break;
    }
    if (/^(?:a1 (?:NO|BAD)|\* BYE)(?:\s|$)/u.test(line)) {
      throw new Error("IMAP server rejected CAPABILITY probe.");
    }
  }
  if (!capabilityDone || !hasImap4Rev1) {
    throw new Error("IMAP server did not advertise IMAP4rev1 capability.");
  }

  logoutTimer = setTimeout(() => {
    socket.destroy();
  }, LOGOUT_WAIT_MS);
  socket.write("a2 LOGOUT\r\n");
  for (let count = 0; count < MAX_RESPONSE_LINES; count += 1) {
    try {
      const line = await readLine();
      if (/^a2 OK(?:\s|$)/u.test(line)) {
        break;
      }
    } catch {
      break;
    }
  }

  process.stdout.write(
    `Verified IMAP TLS (${protocol}) greeting and IMAP4rev1 capability on ${host}:${port}.\n`
  );
} finally {
  clearTimeout(deadlineTimer);
  if (logoutTimer !== undefined) {
    clearTimeout(logoutTimer);
  }
  socket.destroy();
}
