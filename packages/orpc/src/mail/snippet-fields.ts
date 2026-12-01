import { ORPCError } from "@orpc/server";
import { getUnresolvedSnippetFields } from "@quieter/mail/compose/schema";
import type { ComposeDraftAnchor } from "@quieter/mail/compose/schema";
import { getAuthoredSnippetContent } from "@quieter/mail/compose/snippet-quotes";

import type { MailRequestContext } from "../gmail-request";
import { queriesMailOperations } from "./queries";

export const assertSnippetFieldsResolved = async ({
  context,
  mailboxId,
  message,
}: {
  context: MailRequestContext;
  mailboxId: string;
  message: {
    bodyHtml: string;
    bodyText: string;
    draftAnchor?: ComposeDraftAnchor | null;
  };
}) => {
  let fields = getUnresolvedSnippetFields(message);
  const anchor = message.draftAnchor;
  if (fields.length > 0 && anchor) {
    const thread = await queriesMailOperations
      .getThread({
        context,
        input: { mailboxId, prefetch: true, threadId: anchor.sourceThreadId },
      })
      .catch((error: unknown) => {
        if (error instanceof ORPCError && error.code === "NOT_FOUND") {
          return null;
        }
        throw new ORPCError(
          error instanceof ORPCError ? error.code : "INTERNAL_SERVER_ERROR",
          {
            cause: error,
            data: { sendNotStarted: true },
            message:
              error instanceof ORPCError
                ? error.message
                : "Could not check the quoted message. Please try again.",
            status: error instanceof ORPCError ? error.status : undefined,
          }
        );
      });
    const source = thread?.messages.find(
      (candidate) => candidate.id === anchor.sourceMessageId
    );
    if (source) {
      const { authoredBodyHtml, authoredBodyText } = getAuthoredSnippetContent(
        message,
        source
      );
      fields = getUnresolvedSnippetFields({
        bodyHtml: authoredBodyHtml,
        bodyText: authoredBodyText,
      });
    }
  }
  if (fields.length > 0) {
    throw new ORPCError("BAD_REQUEST", {
      data: { sendNotStarted: true, unresolvedSnippetFields: fields },
      message: "Complete the marked snippet fields before sending.",
    });
  }
};
