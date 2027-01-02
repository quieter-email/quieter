import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  organizationMailSendIdempotency,
  scheduledMailSend,
} from "@quieter/database/schema";
import {
  getGmailMessageMetadata,
  resolveGmailUnsubscribe,
} from "@quieter/gmail";
import { normalizeComposeBodyHtml } from "@quieter/mail/compose/mime";
import {
  findInvalidMailAddresses,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import { reportError } from "@quieter/observability";
import { and, eq, sql } from "drizzle-orm";

import {
  captureMailboxDraftMemory,
  captureMailboxMessageMemory,
} from "../ai-memory-capture";
import {
  deleteGmailComposeDraft,
  getGmailComposeSendStatus,
  saveGmailDraft,
  sendGmailMessage,
  sendGmailUnsubscribe,
} from "../gmail-compose";
import { callGmail, createSendNotStartedError } from "../gmail-request";
import type { MailRequestContext } from "../gmail-request";
import { assertOwnedGmailMailbox } from "../mailbox/access";
import { resolveComposeSenderAddress } from "../mailbox/sender";
import { assertAccessibleMailbox } from "../mailbox/service";
import {
  saveManagedDraft,
  deleteManagedDraft,
} from "../managed-mail/messages/drafts";
import { sendManagedMailboxMessage } from "../managed-mail/messages/send";
import {
  removeDraftMetadata,
  saveDraftMetadata,
  assertRoomForDraftFields,
} from "../reminders/draft-state";
import { hashRequest } from "../request-hash";
import {
  assertComposeNotScheduled,
  assertComposeSendAttemptActive,
  resolveComposeSourceDraftId,
} from "../scheduled-send/reservation";
import { withMailComposeLock } from "./compose-lock";
import {
  assertDeferredMailDeliveryEnabled,
  assertSupportedComposeProvider,
  isDeferredMailDeliveryEnabled,
} from "./delivery-policy";
import { learnAiMemoryFromMailAction } from "./feedback";
import type { MailInputs } from "./inputs";

const parseListUnsubscribeMailto = (value: string | undefined) => {
  if (!value) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This message does not have a valid unsubscribe option.",
    });
  }
  let url: URL;
  let path: string;

  try {
    url = new URL(value);
    path = decodeURIComponent(url.pathname);
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: "This message does not expose a valid unsubscribe address.",
    });
  }

  if (url.protocol !== "mailto:") {
    throw new ORPCError("BAD_REQUEST", {
      message: "This message does not expose a valid unsubscribe address.",
    });
  }

  const recipients = [
    ...new Set([
      ...splitMailAddressList(path),
      ...splitMailAddressList(url.searchParams.get("to") ?? ""),
    ]),
  ];

  if (
    recipients.length === 0 ||
    recipients.some(
      (recipient) => findInvalidMailAddresses(recipient).length > 0
    )
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This message does not expose a valid unsubscribe address.",
    });
  }

  return {
    body: url.searchParams.get("body") ?? "",
    subject: url.searchParams.get("subject") ?? "",
    to: recipients.join(", "),
  };
};

const resolveUnsubscribeMessage = async (
  accessToken: string,
  messageId: string,
  signal?: AbortSignal
) => {
  const message = await getGmailMessageMetadata(accessToken, messageId, signal);
  const headers = message.payload?.headers ?? [];
  const { key, mailto, oneClickUrl } = resolveGmailUnsubscribe(headers);
  if (key === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This message does not identify a mailing list or sender.",
    });
  }
  const outbound = oneClickUrl
    ? { url: oneClickUrl }
    : parseListUnsubscribeMailto(mailto);
  return {
    headers,
    key,
    outbound,
    requestHash: hashRequest({ key, outbound }),
  };
};

const readComposeSendStatus = async ({
  context,
  input,
  selectedMailbox,
}: {
  context: MailRequestContext;
  input: MailInputs["getComposeSendStatus"];
  selectedMailbox: Awaited<ReturnType<typeof assertAccessibleMailbox>>;
}) => {
  if (selectedMailbox.provider !== "managed") {
    return await callGmail(
      context,
      input.mailboxId,
      async (accessToken) =>
        await getGmailComposeSendStatus(
          accessToken,
          input.mailboxId,
          input,
          context.signal
        ),
      { kind: "read" }
    );
  }
  const [operation] = await db
    .select()
    .from(organizationMailSendIdempotency)
    .where(
      and(
        eq(
          organizationMailSendIdempotency.organizationId,
          selectedMailbox.organizationId ?? ""
        ),
        sql`${organizationMailSendIdempotency.snapshot}->>'mailboxId' = ${input.mailboxId}`,
        eq(
          organizationMailSendIdempotency.idempotencyKey,
          `compose:${input.mailboxId}:${input.sendOperationId}`
        )
      )
    )
    .limit(1);
  if (
    operation === undefined ||
    operation.status === "rejected" ||
    operation.status === "prepared" ||
    operation.status === "pending"
  ) {
    return {
      definitiveRejection: operation?.status === "rejected",
      status: "rejected" as const,
    };
  }
  if (
    (operation.status === "accepted" || operation.status === "completed") &&
    operation.response
  ) {
    return {
      id: operation.id,
      messageId: operation.response.messageId ?? undefined,
      status: "sent" as const,
      threadId: operation.snapshot?.threadId ?? operation.id,
    };
  }
  return { status: "pending" as const };
};

type ComposeSendStatusRequest = Omit<
  Parameters<typeof readComposeSendStatus>[0],
  "selectedMailbox"
>;

const submitComposeMessage = async ({
  context,
  input,
  onSubmission,
  scheduledSendId,
}: {
  context: MailRequestContext;
  input: MailInputs["sendMessage"];
  onSubmission: () => void;
  scheduledSendId?: string;
}) => {
  if (input.message.followUpReminder) {
    assertDeferredMailDeliveryEnabled("reminder", { sendNotStarted: true });
  }
  if (scheduledSendId !== undefined) {
    assertDeferredMailDeliveryEnabled("scheduled-send", {
      sendNotStarted: true,
    });
  }
  const selectedMailbox = await assertAccessibleMailbox({
    mailboxId: input.mailboxId,
    userId: context.userId,
  });
  assertSupportedComposeProvider(selectedMailbox.provider, {
    sendNotStarted: true,
  });
  if (!selectedMailbox.capabilities.canSend) {
    throw new ORPCError("FORBIDDEN", {
      message: "You do not have permission to send from this mailbox.",
    });
  }
  if (selectedMailbox.provider === "gmail") {
    await resolveComposeSenderAddress({
      mailbox: selectedMailbox,
      mode: "send",
      senderAddress: input.message.senderAddress,
    });
  }
  const sourceDraftId = await resolveComposeSourceDraftId({
    ...input.message,
    mailboxId: input.mailboxId,
    provider: selectedMailbox.provider,
  });
  return await withMailComposeLock(
    input.mailboxId,
    `source:${sourceDraftId ?? input.message.localId}`,
    async () => {
      await assertComposeSendAttemptActive({
        mailboxId: input.mailboxId,
        scheduledSendId,
        sendOperationId: input.message.sendOperationId ?? input.message.localId,
        userId: context.userId,
      });
      await assertComposeNotScheduled({
        ...input.message,
        draftId: sourceDraftId,
        mailboxId: input.mailboxId,
        scheduledSendId,
      });
      if (selectedMailbox.provider === "managed") {
        return await sendManagedMailboxMessage({
          ...input,
          onSubmission,
          userId: context.userId,
        });
      }

      return await callGmail(
        context,
        input.mailboxId,
        async (accessToken) => {
          const sent = await sendGmailMessage(
            accessToken,
            input.mailboxId,
            input.message,
            context.signal,
            selectedMailbox.organizationId,
            context.userId,
            onSubmission
          );
          if (sourceDraftId) {
            await removeDraftMetadata({
              draftId: sourceDraftId,
              mailboxId: input.mailboxId,
              userId: context.userId,
            });
          }
          await captureMailboxMessageMemory({
            actorUserId: context.userId,
            mailboxId: input.mailboxId,
            message: {
              bcc: input.message.recipients.bcc,
              bodyHtml: input.message.bodyHtml,
              bodyText: input.message.bodyText,
              cc: input.message.recipients.cc,
              date: new Date().toISOString(),
              id: sent.id,
              inReplyTo: input.message.replyContext?.messageHeaderId,
              subject: input.message.subject,
              threadId: sent.threadId ?? sent.id,
              to: input.message.recipients.to,
            },
            source: "sent",
          }).catch((error: unknown) => {
            reportError(error, {
              operation: "Could not record sent-message learning.",
            });
          });
          return sent;
        },
        { kind: "send" }
      );
    }
  );
};

export const composeMailOperations = {
  deleteDraft: async ({
    context,
    input,
    requireExistingDraft = false,
  }: {
    context: MailRequestContext;
    input: MailInputs["deleteDraft"];
    requireExistingDraft?: boolean;
  }) => {
    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    assertSupportedComposeProvider(selectedMailbox.provider);
    if (selectedMailbox.provider === "managed") {
      return await deleteManagedDraft({
        ...input,
        requireExisting: requireExistingDraft,
        userId: context.userId,
      });
    }

    const deleted = await callGmail(
      context,
      input.mailboxId,
      async (accessToken) =>
        await deleteGmailComposeDraft(
          accessToken,
          input.mailboxId,
          { ...input, requireExisting: requireExistingDraft },
          context.signal
        )
    );
    await removeDraftMetadata({ ...input, userId: context.userId });
    return deleted;
  },
  getClientComposeSendStatus: async ({
    context,
    input,
  }: ComposeSendStatusRequest) => {
    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    assertSupportedComposeProvider(selectedMailbox.provider);
    const direct = await readComposeSendStatus({
      context,
      input,
      selectedMailbox,
    });
    if (direct.status !== "rejected" || !isDeferredMailDeliveryEnabled()) {
      return direct;
    }

    const [delivery] = await db
      .select({
        errorMessage: scheduledMailSend.errorMessage,
        sentMessageId: scheduledMailSend.sentMessageId,
        status: scheduledMailSend.status,
      })
      .from(scheduledMailSend)
      .where(
        and(
          eq(scheduledMailSend.mailboxId, input.mailboxId),
          eq(scheduledMailSend.userId, context.userId),
          eq(scheduledMailSend.sendOperationId, input.sendOperationId)
        )
      )
      .limit(1);

    switch (delivery?.status) {
      case "preparing":
      case "scheduled":
      case "sending":
      case "uncertain": {
        return { status: "pending" as const };
      }
      case "sent": {
        return {
          ...(delivery.sentMessageId ? { id: delivery.sentMessageId } : {}),
          ...(delivery.sentMessageId && selectedMailbox.provider === "gmail"
            ? { messageId: delivery.sentMessageId }
            : {}),
          status: "sent" as const,
        };
      }
      case "failed": {
        return {
          definitiveRejection: true,
          ...(delivery.errorMessage
            ? { errorMessage: delivery.errorMessage }
            : {}),
          status: "rejected" as const,
        };
      }
      case "cancelled": {
        return {
          cancelled: true as const,
          definitiveRejection: true,
          status: "rejected" as const,
        };
      }
      default: {
        return direct;
      }
    }
  },
  getComposeSendStatus: async ({
    context,
    input,
  }: ComposeSendStatusRequest) => {
    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    assertSupportedComposeProvider(selectedMailbox.provider);
    return await readComposeSendStatus({ context, input, selectedMailbox });
  },
  previewUnsubscribe: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["unsubscribeFromMessage"];
  }) => {
    const mailbox = await assertOwnedGmailMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    return await callGmail(
      context,
      input.mailboxId,
      async (accessToken, signal) => {
        const { outbound, requestHash } = await resolveUnsubscribeMessage(
          accessToken,
          input.messageId,
          signal
        );
        if ("url" in outbound) {
          return {
            host: new URL(outbound.url).hostname,
            method: "POST" as const,
            requestHash,
          };
        }
        return { ...outbound, from: mailbox.emailAddress, requestHash };
      },
      { kind: "read" }
    );
  },
  saveDraft: async ({
    context,
    input,
    isRestoredSend = false,
    privateContext = false,
  }: {
    context: MailRequestContext;
    isRestoredSend?: boolean;
    privateContext?: boolean;
    input: MailInputs["saveDraft"];
  }) => {
    if (input.draft.followUpReminder) {
      assertDeferredMailDeliveryEnabled("reminder");
    }
    const selectedMailbox = await assertAccessibleMailbox({
      mailboxId: input.mailboxId,
      userId: context.userId,
    });
    assertSupportedComposeProvider(selectedMailbox.provider);
    if (!selectedMailbox.capabilities.canSend) {
      throw new ORPCError("FORBIDDEN", {
        message: "You do not have permission to send from this mailbox.",
      });
    }
    if (selectedMailbox.provider === "gmail") {
      await resolveComposeSenderAddress({
        mailbox: selectedMailbox,
        mode: "draft",
        senderAddress: input.draft.senderAddress,
      });
    }
    const sourceDraftId = await resolveComposeSourceDraftId({
      ...input.draft,
      mailboxId: input.mailboxId,
      provider: selectedMailbox.provider,
    });
    return await withMailComposeLock(
      input.mailboxId,
      `source:${sourceDraftId ?? input.draft.localId}`,
      async () => {
        await assertComposeNotScheduled({
          ...input.draft,
          draftId: sourceDraftId,
          mailboxId: input.mailboxId,
          scheduledSendId: undefined,
        });
        if (selectedMailbox.provider === "managed") {
          const saved = await saveManagedDraft({
            ...input,
            draft: {
              ...input.draft,
              ...input.draft.snippetSource,
              snippetSource: undefined,
            },
            isRestoredSend,
            privateContext,
            userId: context.userId,
          });
          await saveDraftMetadata({
            draftId: saved.draftId,
            intent: input.draft.followUpReminder,
            mailboxId: input.mailboxId,
            userId: context.userId,
          });
          await captureMailboxDraftMemory({
            draft: saved,
            draftId: saved.draftId,
            mailboxId: input.mailboxId,
            userId: context.userId,
          });
          return {
            ...saved,
            ...(input.draft.followUpReminder === undefined
              ? {}
              : { followUpReminder: input.draft.followUpReminder }),
          };
        }

        return await callGmail(
          context,
          input.mailboxId,
          async (accessToken) => {
            const snippetSource = input.draft.snippetSource && {
              bodyHtml: normalizeComposeBodyHtml({
                bodyHtml: input.draft.snippetSource.bodyHtml,
                inlineImages: input.draft.inlineImages,
              }),
              bodyText: input.draft.snippetSource.bodyText,
            };
            if (snippetSource) {
              // Before Gmail changes, or the fields would no longer match it.
              await assertRoomForDraftFields(context.userId, snippetSource);
            }
            const saved = await saveGmailDraft(
              accessToken,
              input.mailboxId,
              { ...input.draft, snippetSource },
              context.signal
            );
            await saveDraftMetadata({
              draftId: saved.draftId,
              intent: input.draft.followUpReminder,
              mailboxId: input.mailboxId,
              messageId: saved.messageId,
              snippetSource,
              userId: context.userId,
            });
            await captureMailboxDraftMemory({
              draft: input.draft,
              draftId: saved.draftId,
              mailboxId: input.mailboxId,
              userId: context.userId,
            });
            return {
              ...saved,
              ...snippetSource,
              senderAddress: undefined,
              ...(input.draft.followUpReminder === undefined
                ? {}
                : { followUpReminder: input.draft.followUpReminder }),
            };
          }
        );
      }
    );
  },
  sendMessage: async ({
    context,
    input,
    scheduledSendId,
  }: {
    context: MailRequestContext;
    input: MailInputs["sendMessage"];
    scheduledSendId?: string;
  }) => {
    let mayBeSubmitted = false;
    try {
      return await submitComposeMessage({
        context,
        input,
        onSubmission: () => {
          mayBeSubmitted = true;
        },
        scheduledSendId,
      });
    } catch (error) {
      const isRefusal =
        error instanceof ORPCError && error.status >= 400 && error.status < 500;
      // A direct send can be a repeat of one that already went out. Only the
      // scheduler knows that nothing was submitted before.
      if (scheduledSendId === undefined || mayBeSubmitted || isRefusal) {
        throw error;
      }
      throw createSendNotStartedError(error);
    }
  },
  unsubscribeFromMessage: async ({
    context,
    input,
  }: {
    context: MailRequestContext;
    input: MailInputs["unsubscribeFromMessage"];
  }) =>
    await callGmail(context, input.mailboxId, async (accessToken, signal) => {
      const { headers, key, outbound, requestHash } =
        await resolveUnsubscribeMessage(accessToken, input.messageId, signal);
      if (
        input.expectedRequestHash !== undefined &&
        input.expectedRequestHash !== requestHash
      ) {
        throw new ORPCError("CONFLICT", {
          message:
            "The unsubscribe message changed. Review it again before sending.",
        });
      }
      const result = await sendGmailUnsubscribe(
        accessToken,
        input.mailboxId,
        { key, outbound },
        signal
      );

      if (!result.idempotent) {
        await learnAiMemoryFromMailAction({
          action: "unsubscribe",
          mailboxId: input.mailboxId,
          metadata: {
            senderDomain:
              headers
                .find((header) => header.name.toLowerCase() === "from")
                ?.value.match(/@(?<domain>[a-z0-9.-]+\.[a-z]{2,})/iu)
                ?.groups?.domain?.toLowerCase() ?? null,
            subject:
              headers.find((header) => header.name.toLowerCase() === "subject")
                ?.value ?? null,
          },
          targetCount: 1,
          userId: context.userId,
        }).catch((error: unknown) => {
          reportError(error, {
            operation: "Could not record unsubscribe learning.",
          });
        });
      }
      return {
        key,
        newlyRequested: !result.idempotent,
        status: "requested" as const,
      };
    }),
};
