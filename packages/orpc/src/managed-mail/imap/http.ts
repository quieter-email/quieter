import { ORPCError } from "@orpc/server";
import { managedImapFolderName } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { z } from "zod";

import { verifyImapGatewayToken } from "./config";
import { authorizeManagedImapSession, loginManagedImap } from "./credentials";
import {
  assertImapFolderAccess,
  listImapFolders,
  maxImapMessageBytes,
  readImapRevision,
  readImapSnapshot,
  setImapSubscription,
} from "./folders";
import { appendImapDraft, readImapMime } from "./messages";
import type { AuthorizeImapWrite } from "./mutations";
import {
  expungeImapMessages,
  storeImapFlags,
  transferImapMessages,
} from "./mutations";

const folder = z.enum(managedImapFolderName.enumValues);
const uid = z.number().int().min(1).max(4_294_967_295);
const uids = z.array(uid).max(500);
const flags = z.array(z.string().max(64)).max(12);
const maxMimeBase64Length = Math.ceil(maxImapMessageBytes / 3) * 4;
const session = z.object({ sessionToken: z.string().min(1).max(512) });
const selected = session.extend({ folder });
const transfer = selected.extend({
  destination: folder,
  uids: z.array(uid).max(100),
});
const requestSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("login"),
    password: z.string().min(1).max(512),
    username: z.string().min(1).max(320),
  }),
  session.extend({ operation: z.literal("folders") }),
  session.extend({ operation: z.literal("revision") }),
  selected.extend({ operation: z.literal("snapshot") }),
  selected.extend({ operation: z.literal("mime"), uid }),
  selected.extend({ operation: z.literal("header"), uid }),
  selected.extend({
    flags,
    mode: z.enum(["add", "remove", "set"]),
    operation: z.literal("store"),
    uids,
  }),
  transfer.extend({ operation: z.literal("copy") }),
  transfer.extend({ operation: z.literal("move") }),
  selected.extend({ operation: z.literal("expunge"), uids: uids.optional() }),
  selected.extend({
    flags,
    internalDate: z.iso.datetime({ offset: true }).optional(),
    mimeBase64: z.base64().min(4).max(maxMimeBase64Length),
    operation: z.literal("append"),
  }),
  selected.extend({
    operation: z.literal("subscribe"),
    subscribed: z.boolean(),
  }),
]);

const noCache = { "cache-control": "no-store" };

const readGatewayJson = async (request: Request): Promise<unknown> => {
  const maxBytes = maxMimeBase64Length + 8192;
  if (Number(request.headers.get("content-length")) > maxBytes) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", {
      message: "IMAP request exceeds the size limit.",
    });
  }
  const reader = request.body?.getReader();
  if (reader === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Expected an IMAP request.",
    });
  }
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new ORPCError("PAYLOAD_TOO_LARGE", {
          message: "IMAP request exceeds the size limit.",
        });
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(parts, bytes).toString("utf-8"));
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "Expected a JSON IMAP request.",
    });
  }
};

const writeOperations = new Set(["append", "copy", "expunge", "move", "store"]);

export const handleManagedImapRequest = async (
  request: Request
): Promise<Response> => {
  const authorization = request.headers.get("authorization") ?? "";
  if (
    !authorization.startsWith("Bearer ") ||
    !verifyImapGatewayToken(authorization.slice(7))
  ) {
    return Response.json(
      { error: "Authentication required." },
      { headers: noCache, status: 401 }
    );
  }

  let operation = "request";
  try {
    const parsed = requestSchema.safeParse(await readGatewayJson(request));
    if (!parsed.success) {
      throw new ORPCError("BAD_REQUEST", { message: "Invalid IMAP request." });
    }
    const input = parsed.data;
    ({ operation } = input);
    if (input.operation === "login") {
      return Response.json(await loginManagedImap(input), { headers: noCache });
    }
    const { sessionToken } = input;
    const actor = await authorizeManagedImapSession({
      requireWrite: writeOperations.has(input.operation),
      sessionToken,
    });
    const authorizeWrite: AuthorizeImapWrite = async (tx) =>
      await authorizeManagedImapSession(
        { requireWrite: true, sessionToken },
        tx
      );
    switch (input.operation) {
      case "folders": {
        return Response.json(await listImapFolders(actor), {
          headers: noCache,
        });
      }
      case "snapshot": {
        return Response.json(await readImapSnapshot(actor, input.folder), {
          headers: noCache,
        });
      }
      case "revision": {
        return Response.json(await readImapRevision(actor), {
          headers: noCache,
        });
      }
      case "mime":
      case "header": {
        const bytes = await readImapMime(actor, {
          ...input,
          headerOnly: input.operation === "header",
        });
        const current = await authorizeManagedImapSession({ sessionToken });
        assertImapFolderAccess(current, input.folder);
        return new Response(new Uint8Array(bytes), {
          headers: { ...noCache, "content-type": "message/rfc822" },
        });
      }
      case "store": {
        return Response.json(
          await storeImapFlags(actor, input, authorizeWrite),
          { headers: noCache }
        );
      }
      case "copy":
      case "move": {
        return Response.json(
          await transferImapMessages(
            actor,
            { ...input, move: input.operation === "move" },
            authorizeWrite
          ),
          { headers: noCache }
        );
      }
      case "expunge": {
        return Response.json(
          await expungeImapMessages(actor, input, authorizeWrite),
          { headers: noCache }
        );
      }
      case "append": {
        return Response.json(
          await appendImapDraft(actor, input, authorizeWrite),
          { headers: noCache }
        );
      }
      case "subscribe": {
        return Response.json(
          await setImapSubscription(actor, input.folder, input.subscribed),
          { headers: noCache }
        );
      }
      default: {
        throw new ORPCError("BAD_REQUEST", {
          message: "Invalid IMAP operation.",
        });
      }
    }
  } catch (error) {
    if (error instanceof ORPCError && error.status < 500) {
      return Response.json(
        { error: error.message },
        { headers: noCache, status: error.status }
      );
    }
    if (!(error instanceof ORPCError)) {
      reportError(new Error("Managed IMAP request failed"), {
        operation: `managed-imap:${operation}`,
      });
    }
    return Response.json(
      { error: "The mailbox is temporarily unavailable." },
      { headers: noCache, status: 503 }
    );
  }
};
