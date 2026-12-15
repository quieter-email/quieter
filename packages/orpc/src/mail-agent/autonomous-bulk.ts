import { ORPCError } from "@orpc/server";
import { mcpAuthBaseUrl } from "@quieter/auth/mcp";
import { z } from "zod";

import {
  bulkMailTools,
  chatBulkMailPrepareSchema,
  createBulkMailActions,
} from "../account-actions/bulk-mail";
import { mailInputSchemas } from "../mail/inputs";
import { labelsMailOperations } from "../mail/labels";
import { hashRequest } from "../request-hash";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";

export const autonomousBulkCapabilities = {
  get_bulk_mail_status: {
    description:
      "Check progress for the bulk job ID in the saved instruction or returned by prepare_bulk_mail in this run.",
    effect: "read",
  },
  prepare_bulk_mail: {
    description:
      "Prepare one bulk change to existing mail only when explicitly requested. Preserve the exact folder, query, custom label names and exclusions. Automatic application requires a search query quoted in the saved instruction or an exact named label. Broader jobs are previews. Report preparation or review status, never claim that queued changes have already happened.",
    effect: "write",
  },
  stop_bulk_mail: {
    description:
      "Stop the exact bulk job named by ID in the saved instruction. Changes already made are kept.",
    effect: "write",
  },
} satisfies Record<string, Pick<AutonomousTool, "description" | "effect">>;

const labelName = mailInputSchemas.createLabel.shape.name;
const { scope } = chatBulkMailPrepareSchema.shape;
const prepareSchema = chatBulkMailPrepareSchema
  .omit({ mailboxId: true })
  .extend({
    action: z.union([
      z.strictObject({
        kind: z.enum([
          "done",
          "return-to-inbox",
          "mark-important",
          "mark-read",
          "mark-unread",
        ]),
      }),
      z.strictObject({
        kind: z.enum(["add-labels", "remove-labels"]),
        labelNames: z.array(labelName).min(1).max(50),
      }),
    ]),
    scope: scope
      .omit({ labelId: true })
      .extend({
        folder: scope.shape.folder.exclude(["spam", "trash"]),
        labelName: labelName.optional(),
      })
      .strict(),
  });
const keySchema = bulkMailTools.get_bulk_mail_status.inputSchema.omit({
  mailboxId: true,
});

type BulkResult = Awaited<
  ReturnType<ReturnType<typeof createBulkMailActions>["prepare"]>
>;

const jobResult = (result: BulkResult, previewOnly = false) => {
  if (result.status === "error") {
    throw new ORPCError("CONFLICT", { message: result.error });
  }
  const { job } = result;
  return {
    ...job,
    previewOnly: previewOnly || job.status === "ready",
  };
};

export const createAutonomousBulkTools = ({
  assertActive,
  context,
  instruction,
  mailboxId,
  runId,
}: AutonomousContext): AutonomousTool[] => {
  const actions = createBulkMailActions({
    userId: context.userId,
    webOrigin: mcpAuthBaseUrl(),
  });
  let prepared: { id: string; previewOnly: boolean } | undefined;
  const jobTool = (
    id: "get_bulk_mail_status" | "stop_bulk_mail"
  ): AutonomousTool => ({
    ...autonomousBulkCapabilities[id],
    id,
    prepare: (args) => {
      const { jobId } = keySchema.parse(args);
      const stop = id === "stop_bulk_mail";
      if (!instruction.includes(jobId) && (stop || jobId !== prepared?.id)) {
        throw new ORPCError("FORBIDDEN", {
          message: "Include the exact bulk job ID in the action instruction.",
        });
      }
      return {
        execute: async () => {
          await assertActive();
          const key = { jobId, mailboxId };
          return stop
            ? jobResult(await actions.stop(key))
            : jobResult(
                await actions.getStatus(key),
                prepared?.id === jobId && prepared.previewOnly
              );
        },
        review: { jobId },
      };
    },
    schema: keySchema,
  });
  return [
    jobTool("get_bulk_mail_status"),
    jobTool("stop_bulk_mail"),
    {
      ...autonomousBulkCapabilities.prepare_bulk_mail,
      id: "prepare_bulk_mail",
      prepare: async (args) => {
        const {
          action,
          intent,
          scope: { labelName: label, ...filters },
        } = prepareSchema.parse(args);
        const { query } = filters;
        const quoted = (text: string) => {
          const delimited = [`"${text}"`, `“${text}”`, `\`${text}\``];
          return delimited.some((term) => instruction.includes(term));
        };
        const words = new Set(instruction.split(/[\s,.!?"“”'`]+/u));
        const names = [
          ...(label ? [label] : []),
          ...("labelNames" in action ? action.labelNames : []),
        ];
        const previewOnly =
          intent === "preview" ||
          (query ? !quoted(query) || !/[\p{L}\p{N}]/u.test(query) : !label) ||
          names.some((name) => !words.has(name) && !quoted(name));
        const labels =
          names.length > 0
            ? await labelsMailOperations.listLabels({
                context,
                input: { mailboxId },
              })
            : [];
        const resolve = (name: string) => {
          const matches = labels.filter(
            (item) => item.type === "user" && item.name === name
          );
          if (matches.length !== 1 || matches[0] === undefined) {
            throw new ORPCError("BAD_REQUEST", {
              message: "Choose an existing custom label by its exact name.",
            });
          }
          return matches[0].id;
        };
        const input = chatBulkMailPrepareSchema.parse({
          action:
            "labelNames" in action
              ? { kind: action.kind, labelIds: action.labelNames.map(resolve) }
              : action,
          intent: previewOnly ? "preview" : "apply",
          mailboxId,
          scope: { ...filters, labelId: label ? resolve(label) : undefined },
        });
        const digest = hashRequest({
          input,
          runId,
          tool: "prepare_bulk_mail",
          userId: context.userId,
        });
        const requestId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
        return {
          execute: async () => {
            await assertActive();
            const job = jobResult(
              await actions.prepare({ ...input, requestId }),
              previewOnly
            );
            prepared = { id: job.id, previewOnly: job.previewOnly };
            return job;
          },
          review: {
            ...input,
            actionLabelNames:
              "labelNames" in action ? action.labelNames : undefined,
            scopeLabelName: label,
          },
        };
      },
      schema: prepareSchema,
    },
  ];
};
