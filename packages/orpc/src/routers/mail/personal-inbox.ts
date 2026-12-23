import { ORPCError } from "@orpc/server";
import { serverEnv } from "@quieter/env/server";
import {
  getThreadWithDetails,
  listLabels,
  listMessagesWithDetails,
} from "@quieter/gmail";
import {
  readComposeQuote,
  textToComposeBodyHtml,
} from "@quieter/mail/compose/body-html";
import { z } from "zod";

import { getRequestHeaders } from "../../context";
import type { OrpcContext } from "../../context";
import { callGmail } from "../../gmail-request";
import { withMailUpdate } from "../../mail-updates";
import { composeMailOperations } from "../../mail/compose";
import { dispatchOrdinaryMail } from "../../mail/dispatch";
import type { MailInputs } from "../../mail/inputs";
import { mailInputSchemas } from "../../mail/inputs";
import { mutationsMailOperations } from "../../mail/mutations";
import { hasPlatformOperationsAccess } from "../../operations-access";
import {
  getPersonalGmailStatus,
  withPersonalGmailOperation,
} from "../../personal-gmail/ownership";
import { browserSessionProcedure, mailboxIdSchema } from "../base";

const inboxScope = z.object({
  buildId: z.string().regex(/^[a-f0-9]{40}$/u),
  epoch: z.int().nonnegative(),
  mailboxId: mailboxIdSchema,
});
const threadScope = inboxScope.extend({
  threadId: z.string().regex(/^[a-fA-F0-9]{1,64}$/u),
});

const authorizeInbox = async (
  context: OrpcContext & { userId: string },
  input: z.infer<typeof inboxScope>,
  write = false
) => {
  context.resHeaders?.set("Cache-Control", "private, no-store");
  const origin = serverEnv.BETTER_AUTH_URL;
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "production" ||
    !origin ||
    getRequestHeaders(context).get("origin") !== new URL(origin).origin
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "Open this inbox from production settings.",
    });
  }
  const status = await getPersonalGmailStatus(
    {
      mailboxId: input.mailboxId,
      userId: context.userId,
    },
    { includeBlockers: write }
  );
  if (!status) {
    throw new ORPCError("FORBIDDEN");
  }
  if (
    status.phase !== "active" ||
    status.epoch !== input.epoch ||
    (status.buildId ?? status.availableBuildId) !== input.buildId ||
    (write && (status.owner !== "staging" || status.buildId !== input.buildId))
  ) {
    throw new ORPCError("CONFLICT", {
      message: "The active mailbox or build changed. Reopen the inbox.",
    });
  }
};

const changeMail = withMailUpdate(
  mutationsMailOperations.applyChanges,
  "mailbox.changed",
  {
    trackedByGmail: ({ command }) => command.kind !== "set-placement",
  }
);
const saveDraft = withMailUpdate(composeMailOperations.saveDraft);
const inboxChange = threadScope.extend({
  action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("archive") }),
    z.object({ kind: z.literal("read"), read: z.boolean() }),
    z.object({
      apply: z.boolean(),
      kind: z.literal("label"),
      labelId: z.string().min(1).max(255),
    }),
  ]),
  messageIds: z
    .array(z.string().regex(/^[a-fA-F0-9]{1,64}$/u))
    .min(1)
    .max(100),
  requestId: z.uuid(),
});

export const personalInboxProcedures = {
  personalInboxCompose: browserSessionProcedure
    .input(
      inboxScope.extend({
        action: z.enum(["save", "send"]),
        body: z.string().trim().min(1).max(24_000),
        confirmed: z.literal(true),
        requestId: z.uuid(),
        subject: z
          .string()
          .trim()
          .min(1)
          .max(255)
          .regex(/^[^\r\n]+$/u),
        to: z.email().max(254),
      })
    )
    .handler(async ({ context, input }) => {
      await authorizeInbox(context, input, true);
      const { mailboxId, buildId, epoch, requestId, action } = input;
      return await withPersonalGmailOperation(
        {
          actorUserId: context.userId,
          buildId,
          epoch,
          mailboxId,
          procedure: "mail.personalInboxCompose",
          source: "candidate",
        },
        async () => {
          const message = {
            attachments: [],
            bodyHtml: textToComposeBodyHtml(input.body),
            bodyText: input.body,
            inlineImages: [],
            localId: requestId,
            recipients: { bcc: "", cc: "", to: input.to },
            saveStatus: "idle",
            sendOperationId: requestId,
            subject: input.subject,
            updatedAt: Date.now(),
          };
          if (action === "save") {
            await saveDraft({
              context,
              input: mailInputSchemas.saveDraft.parse({
                draft: message,
                mailboxId,
              }),
            });
          } else {
            await dispatchOrdinaryMail({
              allowUndoHold: false,
              context,
              ...mailInputSchemas.sendMessage.parse({ mailboxId, message }),
            });
          }
          return { action, requestId };
        }
      );
    }),
  personalInboxList: browserSessionProcedure
    .input(inboxScope)
    .handler(async ({ context, input }) => {
      await authorizeInbox(context, input);
      const page = await callGmail(
        context,
        input.mailboxId,
        async (token, signal) =>
          await listMessagesWithDetails(token, {
            mailbox: "inbox",
            maxResults: 15,
            signal,
          }),
        { kind: "read" }
      );
      if (!(await hasPlatformOperationsAccess(context.userId))) {
        throw new ORPCError("FORBIDDEN");
      }
      return page.messages.map(
        ({ threadId, subject, from, isUnread, internalDate }) => ({
          from,
          internalDate,
          isUnread,
          subject,
          threadId,
        })
      );
    }),
  personalInboxModify: browserSessionProcedure
    .input(inboxChange)
    .handler(async ({ context, input }) => {
      await authorizeInbox(context, input, true);
      const {
        mailboxId,
        buildId,
        epoch,
        action,
        threadId,
        messageIds,
        requestId,
      } = input;
      return await withPersonalGmailOperation(
        {
          actorUserId: context.userId,
          buildId,
          epoch,
          mailboxId,
          procedure: "mail.personalInboxModify",
          source: "candidate",
        },
        async () => {
          if (action.kind === "label") {
            const labels = await callGmail(
              context,
              mailboxId,
              async (token, signal) => await listLabels(token, signal),
              { kind: "read" }
            );
            if (
              !labels.some(
                (label) => label.type === "user" && label.id === action.labelId
              )
            ) {
              throw new ORPCError("BAD_REQUEST", {
                message: "Choose a label from this inbox.",
              });
            }
          }
          let command: MailInputs["applyChanges"]["command"];
          if (action.kind === "archive") {
            command = { kind: "set-placement", placement: "done" };
          } else if (action.kind === "read") {
            command = { kind: "set-read", read: action.read };
          } else {
            command = {
              addIds: action.apply ? [action.labelId] : [],
              kind: "set-labels",
              removeIds: action.apply ? [] : [action.labelId],
            };
          }
          const result = await changeMail({
            context,
            input: mailInputSchemas.applyChanges.parse({
              command,
              mailboxId,
              requestId,
              targets: [{ messageIds, threadId }],
            }),
          });
          if (
            result.receipt?.status !== "completed" ||
            result.targets[0]?.status !== "applied"
          ) {
            throw new ORPCError("CONFLICT", {
              message:
                "The change could not be confirmed. Refresh the inbox before trying again.",
            });
          }
          return { requestId };
        }
      );
    }),
  personalInboxThread: browserSessionProcedure
    .input(threadScope)
    .handler(async ({ context, input }) => {
      await authorizeInbox(context, input);
      const thread = await callGmail(
        context,
        input.mailboxId,
        async (token, signal) => {
          const [result, labels] = await Promise.all([
            getThreadWithDetails(token, input.threadId, signal, undefined, 100),
            listLabels(token, signal),
          ]);
          return {
            labels: labels
              .filter((label) => label.type === "user")
              .map(({ id, name }) => ({ id, name })),
            messages: result.messages.map(
              ({ id, from, bodyText, bodyHtml, snippet, labelIds }) => ({
                body:
                  bodyText ||
                  (bodyHtml && readComposeQuote(bodyHtml).text) ||
                  snippet,
                from,
                id,
                labelIds: labelIds ?? [],
              })
            ),
            subject: result.subject,
          };
        },
        { kind: "read" }
      );
      if (!(await hasPlatformOperationsAccess(context.userId))) {
        throw new ORPCError("FORBIDDEN");
      }
      return thread;
    }),
};
