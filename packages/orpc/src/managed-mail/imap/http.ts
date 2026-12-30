import { ORPCError } from "@orpc/server";
import { managedImapFolderName } from "@quieter/database/schema";
import { reportError } from "@quieter/observability";
import { z } from "zod";

import { isAuthenticatedImapGateway } from "./config";
import {
  authorizeManagedImapSession,
  loginManagedImap,
  revokeManagedImapSession,
} from "./credentials";
import { countImapDownload } from "./downloads";
import {
  assertImapFolderAccess,
  listImapFolders,
  maxImapMessageBytes,
  readImapFolderStatus,
  readImapRevision,
  readImapSnapshotPage,
  setImapSubscription,
} from "./folders";
import {
  appendImapDraft,
  maxImapHeaderBatch,
  readImapHeaders,
  readImapMime,
} from "./messages";
import type { AuthorizeImapWrite } from "./mutations";
import {
  expungeImapMessages,
  storeImapFlags,
  transferImapMessages,
} from "./mutations";

const folderName = z.enum(managedImapFolderName.enumValues);
const folder = z
  .string()
  .max(512)
  .transform((value) => {
    const parsed = folderName.safeParse(value);
    if (!parsed.success) {
      throw new ORPCError("NOT_FOUND", { message: "Folder not found." });
    }
    return parsed.data;
  });
const uid = z.number().int().min(1).max(4_294_967_295);
const uids = z.array(uid).max(500);
const flags = z.array(z.string().max(64)).max(12);
const session = z.object({ sessionToken: z.string().min(1).max(512) });
const selected = session.extend({ folder });
const appendHeaders = selected.extend({
  flags,
  internalDate: z.iso
    .datetime({ offset: true })
    .refine((value) => {
      const year = new Date(value).getUTCFullYear();
      return year >= 1 && year <= 9999;
    })
    .optional(),
});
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
  session.extend({
    bytes: z.number().int().nonnegative().optional(),
    operation: z.literal("logout"),
  }),
  session.extend({ operation: z.literal("revision") }),
  session.extend({
    bytes: z.number().int().positive(),
    operation: z.literal("usage"),
  }),
  selected.extend({ operation: z.literal("status") }),
  selected.extend({
    cursor: z
      .object({
        afterUid: uid,
        revision: z.string().regex(/^\d{1,20}$/u),
      })
      .optional(),
    operation: z.literal("snapshotPage"),
  }),
  selected.extend({
    operation: z.literal("mime"),
    uid,
  }),
  selected.extend({
    operation: z.literal("headers"),
    uids: z
      .array(uid)
      .min(1)
      .max(maxImapHeaderBatch)
      .refine((values) => new Set(values).size === values.length),
  }),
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
    operation: z.literal("subscribe"),
    subscribed: z.boolean(),
  }),
]);

const noCache = { "cache-control": "no-store" };

const readGatewayBody = async (request: Request, maxBytes: number) => {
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
  return Buffer.concat(parts, bytes);
};

const decodeGatewayJson = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "Expected a JSON IMAP request.",
    });
  }
};

const writeOperations = new Set(["copy", "expunge", "move", "store"]);

let appendInProgress = false;

const handleImapAppend = async (request: Request): Promise<Response> => {
  const parsed = appendHeaders.safeParse({
    flags: decodeGatewayJson(
      request.headers.get("x-quieter-imap-flags") ?? "[]"
    ),
    folder: request.headers.get("x-quieter-imap-folder"),
    internalDate:
      request.headers.get("x-quieter-imap-internal-date") ?? undefined,
    sessionToken: request.headers.get("x-quieter-imap-session"),
  });
  if (!parsed.success) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Invalid IMAP append request.",
    });
  }
  const { sessionToken } = parsed.data;
  const actor = await authorizeManagedImapSession({
    requireWrite: true,
    sessionToken,
  });
  if (appendInProgress) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: "Another draft is being saved. Try again shortly.",
    });
  }
  appendInProgress = true;
  try {
    const mime = await readGatewayBody(request, maxImapMessageBytes);
    return Response.json(
      await appendImapDraft(
        actor,
        { ...parsed.data, mime },
        async (tx) =>
          await authorizeManagedImapSession(
            { requireWrite: true, sessionToken },
            tx
          )
      ),
      { headers: noCache }
    );
  } finally {
    appendInProgress = false;
  }
};

export const handleManagedImapRequest = async (
  request: Request
): Promise<Response> => {
  if (!isAuthenticatedImapGateway(request)) {
    return Response.json(
      { error: "Gateway authentication failed." },
      { headers: noCache, status: 502 }
    );
  }

  let operation = "request";
  try {
    if (request.headers.get("content-type") === "message/rfc822") {
      operation = "append";
      return await handleImapAppend(request);
    }
    const body = await readGatewayBody(request, 8192);
    const parsed = requestSchema.safeParse(
      decodeGatewayJson(body.toString("utf-8"))
    );
    if (!parsed.success) {
      throw new ORPCError("BAD_REQUEST", { message: "Invalid IMAP request." });
    }
    const input = parsed.data;
    ({ operation } = input);
    if (input.operation === "login") {
      return Response.json(await loginManagedImap(input), { headers: noCache });
    }
    const { sessionToken } = input;
    if (input.operation === "logout") {
      return Response.json(await revokeManagedImapSession(input), {
        headers: noCache,
      });
    }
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
      case "snapshotPage": {
        return Response.json(
          await readImapSnapshotPage(actor, input.folder, input.cursor),
          { headers: noCache }
        );
      }
      case "status": {
        return Response.json(await readImapFolderStatus(actor, input.folder), {
          headers: noCache,
        });
      }
      case "revision": {
        return Response.json(await readImapRevision(actor), {
          headers: noCache,
        });
      }
      case "usage": {
        const message = await countImapDownload(actor.mailboxId, input.bytes);
        if (message !== null) {
          throw new ORPCError("TOO_MANY_REQUESTS", { message });
        }
        return Response.json({}, { headers: noCache });
      }
      case "headers": {
        const result = await readImapHeaders(actor, input);
        const current = await authorizeManagedImapSession({ sessionToken });
        assertImapFolderAccess(current, input.folder);
        return Response.json(result, { headers: noCache });
      }
      case "mime": {
        const bytes = await readImapMime(actor, input);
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
      case "subscribe": {
        return Response.json(
          await setImapSubscription(actor, input.folder, input.subscribed),
          { headers: noCache }
        );
      }
      default: {
        input satisfies never;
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
      reportError(error, {
        operation: `managed-imap:${operation}`,
      });
    }
    return Response.json(
      { error: "The mailbox is temporarily unavailable." },
      { headers: noCache, status: 503 }
    );
  }
};
