import { AsyncLocalStorage } from "node:async_hooks";

import {
  InMemoryServerEventBus,
  ResourceNotFoundError,
  ResourceTemplate,
  UriTemplate,
} from "@modelcontextprotocol/server";
import type {
  McpHttpHandler,
  McpServer,
  ServerEvent,
} from "@modelcontextprotocol/server";
import { ORPCError } from "@orpc/server";
import { filterMcpMailboxes, getMcpAccount } from "@quieter/auth/mcp";
import type { McpAccount } from "@quieter/auth/mcp";
import { mailUpdateSchema } from "@quieter/mail/updates";
import { createMailUpdateConnection } from "@quieter/orpc/mail-updates";
import {
  assertAccessibleMailbox,
  listAccessibleMailboxState,
} from "@quieter/orpc/mailbox";
import { z } from "zod";

import { readBoundedJson } from "../bounded-json";
import { reportServerError } from "../public-http/runtime";

const changesUri = new UriTemplate("quieter://mailboxes/{mailboxId}/changes");

const listMailboxResources = async (account: McpAccount) => {
  const { groups } = await listAccessibleMailboxState({ userId: account.id });
  return filterMcpMailboxes(
    account.access,
    groups.flatMap(({ mailboxes }) => mailboxes)
  )
    .filter((box) => box.provider !== "api")
    .map(({ id }) => ({
      mailboxId: id,
      uri: changesUri.expand({ mailboxId: id }),
    }));
};

const accessibleMailbox = async (
  account: McpAccount,
  mailboxId: string,
  includeChangeVersion: boolean
) => {
  if (filterMcpMailboxes(account.access, [{ id: mailboxId }]).length === 0) {
    return null;
  }
  try {
    return await assertAccessibleMailbox({
      includeChangeVersion,
      mailboxId,
      userId: account.id,
    });
  } catch (error) {
    if (error instanceof ORPCError && error.code === "NOT_FOUND") {
      return null;
    }
    throw error;
  }
};

export const registerMailboxChanges = (
  server: McpServer,
  account: McpAccount
) => {
  server.registerResource(
    "mailbox-changes",
    new ResourceTemplate(changesUri, {
      list: async () => {
        const mailboxes = await listMailboxResources(account);
        return {
          resources: mailboxes.map(({ mailboxId, uri }) => ({
            name: `Mailbox changes for ${mailboxId}`,
            uri,
          })),
        };
      },
    }),
    {
      description:
        "Subscribe for mailbox changes, then refresh the affected mailbox with mail.listThreads.",
      mimeType: "application/json",
    },
    async (uri, { mailboxId }) => {
      if (typeof mailboxId !== "string") {
        throw new ResourceNotFoundError(uri.href);
      }
      let id: string;
      try {
        id = decodeURIComponent(mailboxId);
      } catch {
        throw new ResourceNotFoundError(uri.href);
      }
      const mailbox = await accessibleMailbox(account, id, true);
      if (mailbox?.mailChangeVersion === undefined) {
        throw new ResourceNotFoundError(uri.href);
      }
      return {
        contents: [
          {
            mimeType: "application/json",
            text: JSON.stringify({
              contentRevision: mailbox.contentRevision,
              mailChangeVersion: String(mailbox.mailChangeVersion),
              mailboxId: mailbox.id,
            }),
            uri: uri.href,
          },
        ],
      };
    }
  );
};

const listenSchema = z.looseObject({
  method: z.literal("subscriptions/listen"),
  params: z.looseObject({
    notifications: z.looseObject({
      resourceSubscriptions: z.array(z.string()),
    }),
  }),
});

export class MailboxSubscription extends InMemoryServerEventBus {
  private readonly watched = new Map<string, string>();
  private readonly pending = new Map<string, string>();
  private socket?: WebSocket;

  async read(request: Request, account: McpAccount) {
    const body = await readBoundedJson(request, 64 * 1024);
    const parsed = listenSchema.safeParse(body);
    if (!parsed.success) {
      return body;
    }
    // The SDK acknowledges every supplied URI when resources.subscribe is true.
    const { notifications } = parsed.data.params;
    const requested = new Set(notifications.resourceSubscriptions);
    if (requested.size > 0) {
      for (const { mailboxId, uri } of await listMailboxResources(account)) {
        if (requested.has(uri)) {
          this.watched.set(mailboxId, uri);
        }
      }
    }
    notifications.resourceSubscriptions = [...this.watched.values()];
    return parsed.data;
  }

  override subscribe(listener: (event: ServerEvent) => void) {
    const unsubscribe = super.subscribe(listener);
    return () => {
      unsubscribe();
      this.socket?.close();
    };
  }

  private async deliver(
    data: string,
    request: Request,
    account: McpAccount,
    handler: McpHttpHandler
  ) {
    try {
      const { mailboxId } = mailUpdateSchema.parse(JSON.parse(data));
      const uri = this.watched.get(mailboxId);
      if (!uri || this.pending.has(mailboxId)) {
        return;
      }
      const alreadyDraining = this.pending.size > 0;
      this.pending.set(mailboxId, uri);
      if (alreadyDraining) {
        return;
      }
      for (const [id, resource] of this.pending) {
        const current = await getMcpAccount(request);
        if (
          current?.id !== account.id ||
          current.consentId !== account.consentId ||
          !(await accessibleMailbox(current, id, false)) ||
          this.listenerCount === 0
        ) {
          await handler.close();
          return;
        }
        handler.notify.resourceUpdated(resource);
        this.pending.delete(id);
      }
    } catch (error) {
      reportServerError(error, "mcp-mail-updates");
      await handler.close();
    }
  }

  async connect(
    handler: McpHttpHandler,
    request: Request,
    account: McpAccount
  ) {
    if (this.listenerCount === 0) {
      return null;
    }
    try {
      const connection = await createMailUpdateConnection(
        account.id,
        account.expiresAt
      );
      if (connection.url === null) {
        throw new Error("Mail updates are unavailable.");
      }
      const url = new URL(connection.url);
      url.protocol = url.protocol === "wss:" ? "https:" : "http:";
      const { webSocket, status } = await fetch(url, {
        headers: { Upgrade: "websocket" },
        redirect: "manual",
        signal: request.signal,
      });
      if (status === 429) {
        await handler.close();
        return Response.json(
          { error: "Too many active subscriptions." },
          { headers: { "cache-control": "no-store" }, status }
        );
      }
      if (!webSocket) {
        throw new Error("Could not connect to mail updates.");
      }
      this.socket = webSocket;
      const runInRequest = AsyncLocalStorage.snapshot();
      webSocket.addEventListener("message", ({ data }) => {
        if (typeof data === "string") {
          runInRequest(() => {
            void this.deliver(data, request, account, handler);
          });
        }
      });
      webSocket.addEventListener("close", () => {
        void handler.close();
      });
      webSocket.addEventListener("error", () => {
        void handler.close();
      });
      webSocket.accept();
      if (this.listenerCount === 0 || request.signal.aborted) {
        webSocket.close();
      }
    } catch (error) {
      await handler.close();
      if (!request.signal.aborted) {
        throw error;
      }
    }
    return null;
  }
}
