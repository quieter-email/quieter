import {
  agentInboxInputs,
  agentInboxOutputs,
} from "@quieter/mail/agent-inboxes";
import { AGENT_INBOXES_API_PATH } from "@quieter/mail/public-api";
import type { z } from "zod";

import { QuieterApiError } from "./api-error";
import type { QuieterRequestOptions } from "./index";

type Inputs = typeof agentInboxInputs;
type Input<K extends keyof Inputs> = z.input<Inputs[K]>;
type Operation<K extends "create" | "send"> = Omit<Input<K>, "operationId"> & {
  operationId?: string;
};
type Request = <T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit,
  idempotencyKey?: string
) => Promise<T>;

export type QuieterAgentInbox = z.output<typeof agentInboxOutputs.create>;
export type QuieterAgentMessage = z.output<
  typeof agentInboxOutputs.thread
>["messages"][number];
export type QuieterAgentMessageSummary = z.output<
  typeof agentInboxOutputs.search
>["messages"][number];
export type QuieterWaitForMessageOptions = QuieterRequestOptions & {
  after?: Date;
  query?: string;
  timeout?: `${number}s` | `${number}m`;
};

export const createAgentInboxClient = (request: Request) => {
  const action =
    <K extends keyof Inputs, T>(name: K, schema: z.ZodType<T>) =>
    async (input: Input<K>, options?: QuieterRequestOptions) => {
      const body = agentInboxInputs[name].parse(input);
      return await request(
        `${AGENT_INBOXES_API_PATH}/${name}`,
        schema,
        {
          body: JSON.stringify(body),
          headers: { "content-type": "application/json" },
          method: "POST",
          redirect: "error",
          signal: options?.signal,
        },
        "operationId" in body ? body.operationId : undefined
      );
    };

  const create = action("create", agentInboxOutputs.create);
  const list = action("list", agentInboxOutputs.list);
  const search = action("search", agentInboxOutputs.search);
  const send = action("send", agentInboxOutputs.send);
  const thread = action("thread", agentInboxOutputs.thread);
  const waitForMessage = async ({
    after,
    mailboxId,
    query,
    signal: callerSignal,
    timeout = "1m",
  }: QuieterWaitForMessageOptions & {
    mailboxId: string;
  }): Promise<QuieterAgentMessage> => {
    const duration =
      Number(timeout.slice(0, -1)) * (timeout.endsWith("m") ? 60_000 : 1000);
    if (!/^[1-9]\d*[sm]$/u.test(timeout) || duration > 86_400_000) {
      throw new RangeError(
        "Use a positive whole number of seconds or minutes up to 24 hours."
      );
    }
    if (after && !Number.isFinite(after.getTime())) {
      throw new RangeError("Use a valid date for after.");
    }
    const deadline = AbortSignal.timeout(duration);
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, deadline])
      : deadline;
    const receivedAfter = after?.toISOString();
    let pageToken: string | undefined;
    while (true) {
      signal.throwIfAborted();
      let delay = 3000;
      try {
        const { messages, nextPageToken } = await search(
          { inboxOnly: true, mailboxId, pageToken, query, receivedAfter },
          { signal }
        );
        const matches = messages.filter(
          (message) =>
            message.direction !== "outbound" &&
            (!after ||
              (message.receivedAt !== undefined &&
                Date.parse(message.receivedAt) > after.getTime()))
        );
        for (const match of matches) {
          // A person may have moved the thread to Trash since the search.
          // oxlint-disable-next-line eslint/no-await-in-loop -- Stop after the first visible match.
          const result = await thread(
            { mailboxId, messageId: match.id, threadId: match.threadId },
            { signal }
          ).catch((error: unknown) => {
            if (error instanceof QuieterApiError && error.status === 404) {
              return;
            }
            throw error;
          });
          const message = result?.messages.find(({ id }) => id === match.id);
          if (message) {
            return message;
          }
        }
        pageToken = nextPageToken;
        if (pageToken !== undefined) {
          continue;
        }
      } catch (error) {
        if (!(error instanceof QuieterApiError) || error.status !== 429) {
          throw error;
        }
        delay = Math.max(delay, (error.retryAfterSeconds ?? 0) * 1000);
      }
      signal.throwIfAborted();
      const pause = new AbortController();
      // oxlint-disable-next-line promise/avoid-new -- Node 20 and browsers need a portable, cancellable timer.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(delay, duration));
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { signal: pause.signal }
        );
      });
      pause.abort();
    }
  };

  return {
    attachment: action("attachment", agentInboxOutputs.attachment),
    async create(input: Operation<"create">, options?: QuieterRequestOptions) {
      const operationId = input.operationId ?? globalThis.crypto.randomUUID();
      const inbox = await create({ ...input, operationId }, options);
      return {
        ...inbox,
        operationId,
        async waitForMessage(wait?: QuieterWaitForMessageOptions) {
          return await waitForMessage({ ...wait, mailboxId: inbox.mailboxId });
        },
      };
    },
    async list(options?: QuieterRequestOptions) {
      return await list({}, options);
    },
    retire: action("retire", agentInboxOutputs.retire),
    search,
    async send(input: Operation<"send">, options?: QuieterRequestOptions) {
      const operationId = input.operationId ?? globalThis.crypto.randomUUID();
      const result = await send({ ...input, operationId }, options);
      return { ...result, operationId };
    },
    subscribe: action("subscribe", agentInboxOutputs.subscribe),
    thread,
    unsubscribe: action("unsubscribe", agentInboxOutputs.unsubscribe),
    update: action("update", agentInboxOutputs.update),
    waitForMessage,
  };
};
