import { ORPCError } from "@orpc/server";
import type { MailCommand } from "@quieter/mail/data-plane";
import { MAILBOX_LABELS } from "@quieter/mail/messages";
import {
  createReminderSchema,
  reminderDueAtSchema,
  reminderTimeZoneSchema,
} from "@quieter/mail/reminders";
import { mailSnoozeApplySchema } from "@quieter/mail/snooze";
import { z } from "zod";

import { withMailUpdate } from "../mail-updates";
import { mailInputSchemas } from "../mail/inputs";
import { labelsMailOperations } from "../mail/labels";
import { mutationsMailOperations } from "../mail/mutations";
import { queriesMailOperations } from "../mail/queries";
import { createReminder, listReminders } from "../reminders/service";
import { hashRequest } from "../request-hash";
import { applyMailSnooze } from "../snooze/service";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";
import { agentOperationId } from "./catalog";

export const autonomousMailCapabilities = {
  create_label: {
    description:
      "Create a custom mailbox label if it does not exist. Use update_labels to apply it.",
    effect: "write",
  },
  create_reminder: {
    description:
      "Create a private reminder for the incoming conversation. Use an ISO due date with offset, a named time zone and an optional condition such as no reply.",
    effect: "write",
  },
  list_labels: {
    description: "List available custom labels in this mailbox.",
    effect: "read",
  },
  list_reminders: {
    description: "List your active reminders on the incoming conversation.",
    effect: "read",
  },
  move_to_spam: {
    description: "Move only the incoming message to Spam.",
    effect: "trash",
  },
  move_to_trash: {
    description:
      "Move only the incoming message to Trash. It can be restored for 30 days, then it is deleted permanently.",
    effect: "trash",
  },
  read_thread: {
    description:
      "Read a conversation in this mailbox by its thread ID from search_mail.",
    effect: "read",
  },
  search_mail: {
    description:
      "Find conversations in this mailbox by keywords or from:, to:, subject:, after:, before:, has:attachment. Use category all to search across folders.",
    effect: "read",
  },
  set_importance: {
    description:
      "Mark the incoming message important or remove its importance.",
    effect: "write",
  },
  set_placement: {
    description:
      "Move the conversation through the incoming message to Done (archive) or Inbox.",
    effect: "write",
  },
  set_read: {
    description: "Mark the incoming message read or unread.",
    effect: "write",
  },
  snooze: {
    description:
      "Snooze the incoming conversation until an ISO return date with offset in a named time zone.",
    effect: "write",
  },
  update_labels: {
    description:
      "Add or remove existing custom labels on the incoming message, using exact label names. Use create_label first if a requested label is missing.",
    effect: "write",
  },
} satisfies Record<string, Pick<AutonomousTool, "description" | "effect">>;

const labelNames = z.array(mailInputSchemas.createLabel.shape.name).max(20);
const systemLabels = new Set<string>(Object.values(MAILBOX_LABELS));

type Dispatch = () => Promise<unknown>;

const tool = <Schema extends z.ZodObject>(
  id: keyof typeof autonomousMailCapabilities,
  schema: Schema,
  operation:
    | ((value: z.output<Schema>) => Promise<unknown>)
    | {
        preflight: (value: z.output<Schema>) => Dispatch | Promise<Dispatch>;
      }
): AutonomousTool => ({
  ...autonomousMailCapabilities[id],
  id,
  prepare: (args) => {
    const value = schema.parse(args);
    const review = { action: id, arguments: value };
    return typeof operation === "function"
      ? { execute: async () => await operation(value), review }
      : { preflight: async () => await operation.preflight(value), review };
  },
  schema,
});

export const createAutonomousMailTools = ({
  assertActive,
  context,
  mailboxId,
  message,
  runId,
  threadId,
}: AutonomousContext): AutonomousTool[] => {
  const target = { messageIds: [message.id], threadId };
  const labels = async () => {
    const available = await labelsMailOperations.listLabels({
      context,
      input: { mailboxId },
    });
    return available.filter(
      (label) => label.type === "user" && !systemLabels.has(label.id)
    );
  };
  const prepareChange = (
    command: Exclude<MailCommand, { kind: "delete-permanently" }>
  ) => {
    const change = mailInputSchemas.applyChanges.parse({
      command,
      mailboxId,
      requestId: agentOperationId(hashRequest({ command, mailboxId, runId })),
      targets: [target],
    });
    return async () => {
      await assertActive();
      const result = await withMailUpdate(
        mutationsMailOperations.applyChanges,
        "mailbox.changed",
        {
          trackedByGmail: (input) => input.command.kind !== "set-placement",
          trackedByManaged: true,
        }
      )({
        context,
        input: change,
      });
      if (
        result.targets[0]?.status !== "applied" ||
        (result.receipt && result.receipt.status !== "completed")
      ) {
        throw new ORPCError("CONFLICT", {
          message: "The mailbox did not confirm the requested change.",
        });
      }
      return { status: "applied" };
    };
  };
  return [
    tool(
      "search_mail",
      z.strictObject({
        category: mailInputSchemas.listThreads.shape.category,
        pageToken: z.string().max(2048).optional(),
        query: z.string().max(1000),
      }),
      async (value) =>
        await queriesMailOperations.listThreads({
          context,
          input: { ...value, mailboxId, maxResults: 10 },
        })
    ),
    tool(
      "read_thread",
      z.strictObject({ threadId: z.string().trim().min(1).max(512) }),
      async (value) =>
        await queriesMailOperations.getThread({
          context,
          input: { ...value, mailboxId, prefetch: true },
        })
    ),
    tool("list_labels", z.strictObject({}), async () => {
      const available = await labels();
      return available.map(({ name }) => name);
    }),
    tool(
      "create_label",
      z.strictObject({
        name: mailInputSchemas.createLabel.shape.name,
      }),
      {
        preflight: async ({ name }) => {
          const available = await labels();
          const exists = available.some((label) => label.name === name);
          return async () => {
            await assertActive();
            if (exists) {
              return { name, status: "already_exists" };
            }
            const created = await withMailUpdate(
              labelsMailOperations.createLabel,
              "labels.changed"
            )({
              context,
              input: { mailboxId, name },
            });
            return { name: created.name, status: "created" };
          };
        },
      }
    ),
    tool(
      "update_labels",
      z
        .strictObject({ add: labelNames, remove: labelNames })
        .refine(
          ({ add, remove }) =>
            add.length + remove.length > 0 &&
            new Set([...add, ...remove]).size === add.length + remove.length,
          "Choose distinct labels to add or remove."
        ),
      {
        preflight: async ({ add, remove }) => {
          const available = await labels();
          const resolve = (name: string) => {
            const matching = available.filter((label) => label.name === name);
            if (matching.length !== 1 || matching[0] === undefined) {
              throw new ORPCError("BAD_REQUEST", {
                message: "Choose an existing custom label by its exact name.",
              });
            }
            return matching[0].id;
          };
          return prepareChange({
            addIds: add.map(resolve),
            kind: "set-labels",
            removeIds: remove.map(resolve),
          });
        },
      }
    ),
    tool("set_read", z.strictObject({ read: z.boolean() }), {
      preflight: ({ read }) => prepareChange({ kind: "set-read", read }),
    }),
    tool("set_importance", z.strictObject({ important: z.boolean() }), {
      preflight: ({ important }) =>
        prepareChange({ important, kind: "set-importance" }),
    }),
    tool(
      "set_placement",
      z.strictObject({ placement: z.enum(["done", "inbox"]) }),
      {
        preflight: ({ placement }) =>
          prepareChange({ kind: "set-placement", placement }),
      }
    ),
    tool("move_to_spam", z.strictObject({}), {
      preflight: () => prepareChange({ destination: "spam", kind: "move" }),
    }),
    tool("move_to_trash", z.strictObject({}), {
      preflight: () => prepareChange({ destination: "trash", kind: "move" }),
    }),
    tool(
      "snooze",
      z.strictObject({
        returnAt: reminderDueAtSchema,
        timeZone: reminderTimeZoneSchema,
      }),
      {
        preflight: (schedule) => {
          const input = mailSnoozeApplySchema.parse({
            command: { kind: "snooze", ...schedule },
            mailboxId,
            requestId: runId,
            targets: [{ ...target, expectedVersion: null }],
          });
          return async () => {
            const result = await withMailUpdate(
              applyMailSnooze,
              "mailbox.changed",
              { trackedByManaged: true }
            )({
              context,
              input,
            });
            if (result.targets[0]?.status !== "applied") {
              throw new ORPCError("CONFLICT", {
                message: "The mailbox did not confirm the snooze.",
              });
            }
            return { ...schedule, status: "applied" };
          };
        },
      }
    ),
    tool(
      "list_reminders",
      z.strictObject({}),
      async () =>
        await listReminders({
          mailboxId,
          threadId,
          userId: context.userId,
          view: "active",
        })
    ),
    tool(
      "create_reminder",
      z.strictObject({
        condition: z.string().trim().min(1).max(2000).nullable(),
        dueAt: reminderDueAtSchema,
        timeZone: reminderTimeZoneSchema,
        title: createReminderSchema.shape.title,
      }),
      async ({ condition, ...fields }) =>
        await createReminder({
          ...fields,
          mailboxId,
          requestId: runId,
          target: {
            anchorMessageId: message.id,
            condition,
            kind: "thread",
            threadId,
          },
          userId: context.userId,
        })
    ),
  ];
};
