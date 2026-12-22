import { ORPCError } from "@orpc/server";

import type { OrpcContext } from "./context";
import { classifyGmailRequestError } from "./gmail-errors";
import { runAuthorizedGmailMailbox } from "./gmail-mailbox-access";
import { withProductionMailboxOperation } from "./personal-gmail/admission";

export type MailRequestContext = Pick<
  OrpcContext,
  "signal" | "resHeaders" | "scheduleBackgroundTask"
> & {
  retryUnauthorized?: boolean;
  userId: string;
};

export const callGmail = async <T>(
  context: MailRequestContext,
  mailboxId: string,
  operation: (accessToken: string, signal?: AbortSignal) => Promise<T>,
  options?: { kind: "send" | "read" }
): Promise<T> => {
  let operationStarted = false;
  const authorizationStartedAt = performance.now();
  try {
    const run = async () =>
      await runAuthorizedGmailMailbox(
        {
          mailboxId,
          retryUnauthorized: context.retryUnauthorized,
          userId: context.userId,
        },
        async (token) => {
          if (!operationStarted) {
            context.resHeaders?.append(
              "Server-Timing",
              `mail_authorization;dur=${(performance.now() - authorizationStartedAt).toFixed(1)}`
            );
          }
          operationStarted = true;
          const providerStartedAt = performance.now();
          try {
            return await operation(token, context.signal);
          } finally {
            context.resHeaders?.append(
              "Server-Timing",
              `mail_provider;dur=${(performance.now() - providerStartedAt).toFixed(1)}`
            );
          }
        }
      );
    return options?.kind === "read"
      ? await run()
      : await withProductionMailboxOperation(mailboxId, run, context.userId);
  } catch (error) {
    const failure =
      classifyGmailRequestError(error, { headers: context.resHeaders }) ??
      error;
    if (options?.kind === "send" && !operationStarted) {
      const previous = failure instanceof ORPCError ? failure : undefined;
      const data: unknown = previous?.data;
      throw new ORPCError(previous?.code ?? "INTERNAL_SERVER_ERROR", {
        cause: failure,
        data: {
          ...(typeof data === "object" && data !== null ? data : {}),
          sendNotStarted: true,
        },
        defined: previous?.defined,
        message:
          failure instanceof Error
            ? failure.message
            : "The message could not be prepared for sending.",
        status: previous?.status ?? 500,
      });
    }
    throw failure;
  }
};
