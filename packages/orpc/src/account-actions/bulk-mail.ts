import { ORPCError } from "@orpc/server";
import {
  bulkMailJobKeySchema,
  bulkMailPrepareSchema,
} from "@quieter/mail/bulk-jobs";
import type { BulkMailJob } from "@quieter/mail/bulk-jobs";
import { reportError } from "@quieter/observability";
import { z } from "zod";

import type { AccountActionRegistrar, ActionResult } from "./contracts";

const MAX_ASSISTANT_AUTO_START_MATCHES = 10_000;
const MAX_CONNECTED_APP_AUTO_START_MATCHES = 100;

const prepareInput = bulkMailPrepareSchema
  .omit({ autoStart: true })
  .extend({
    intent: z
      .enum(["apply", "preview"])
      .describe(
        "Use apply only when the user explicitly requests the exact change. Use preview when they ask to see the scope first."
      ),
    requestId: bulkMailPrepareSchema.shape.requestId.describe(
      "A UUID for this request. Reuse it if retrying the same request."
    ),
    scope: bulkMailPrepareSchema.shape.scope.describe(
      "One exact folder, search query, or label in this mailbox. Use an empty query for a whole folder or label. Preserve any explicit exclusions."
    ),
  })
  .strict();
const jobKey = bulkMailJobKeySchema.strict();
const mcpGmailUnavailable = bulkMailJobKeySchema
  .pick({ mailboxId: true })
  .extend({
    kind: z.literal("mcp-gmail-bulk-unavailable"),
  });
export const chatBulkMailPrepareSchema = prepareInput.omit({ requestId: true });

export const bulkMailTools = {
  get_bulk_mail_status: {
    annotations: { openWorldHint: false, readOnlyHint: true },
    description:
      "Read the current status, match count, and progress of one bulk mail job. Use the job ID and mailbox ID returned by prepare_bulk_mail.",
    inputSchema: jobKey,
    title: "Check bulk mail progress",
  },
  prepare_bulk_mail: {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      readOnlyHint: false,
    },
    description:
      "Prepare one bulk change for all messages matching the exact scope in one mailbox. Explicit requests for bounded, ordinary changes can start automatically when preparation finishes. Trash, Spam, whole-mailbox changes, and larger jobs require review in Quieter. Share the returned link and check status for confirmed counts.",
    inputSchema: prepareInput,
    title: "Prepare bulk mail change",
  },
  stop_bulk_mail: {
    annotations: { destructiveHint: false, idempotentHint: true },
    description:
      "Stop one bulk mail job when the user asks to stop it. Use its exact job ID and mailbox ID. Changes that already ran are kept.",
    inputSchema: jobKey,
    title: "Stop bulk mail change",
  },
};

type BulkMailTool = keyof typeof bulkMailTools;
type BulkMailActor = {
  mcpClientId?: string;
  mcpConsentId?: string;
  userId: string;
  webOrigin: string;
};
type BulkMailToolResult =
  | { job: BulkMailJob & { webUrl: string }; status: "success" }
  | { error: string; status: "error"; webUrl?: string };

export const createBulkMailActions = ({
  mcpClientId,
  mcpConsentId,
  userId,
  webOrigin,
}: BulkMailActor) => {
  const identity = { mcpClientId, mcpConsentId, userId };
  const getWebUrl = ({
    jobId,
    mailboxId,
  }: {
    jobId?: string;
    mailboxId: string;
  }) => {
    const url = new URL("/", webOrigin);
    url.searchParams.set("mailboxId", mailboxId);
    if (jobId !== undefined) {
      url.searchParams.set("bulkJobId", jobId);
    }
    return url.href;
  };
  const run = async (
    tool: BulkMailTool,
    action: () => Promise<BulkMailJob>
  ): Promise<BulkMailToolResult> => {
    try {
      const job = await action();
      return {
        job: {
          ...job,
          webUrl: getWebUrl({ jobId: job.id, mailboxId: job.mailboxId }),
        },
        status: "success",
      };
    } catch (error) {
      if (error instanceof ORPCError && error.status < 500) {
        const browserFallback = mcpGmailUnavailable.safeParse(error.data);
        return {
          error: error.message,
          status: "error",
          ...(browserFallback.success
            ? { webUrl: getWebUrl(browserFallback.data) }
            : {}),
        };
      }
      reportError(error, {
        boundary: `${mcpClientId === undefined ? "chat" : "mcp"}:${tool}`,
      });
      return {
        error:
          "Quieter could not confirm the bulk job update. Check your bulk activity before retrying.",
        status: "error",
      };
    }
  };

  return {
    getStatus: async (input: z.output<typeof jobKey>) =>
      await run("get_bulk_mail_status", async () => {
        const { getBulkMailJob } = await import("../mail/bulk-job-service");
        return await getBulkMailJob({ ...input, ...identity });
      }),
    prepare: async ({ intent, ...input }: z.output<typeof prepareInput>) =>
      await run("prepare_bulk_mail", async () => {
        const [{ isBulkMailQuarantine }, { prepareBulkMailJob }] =
          await Promise.all([
            import("../mail/bulk-job-access"),
            import("../mail/bulk-job-service"),
          ]);
        const { folder, labelId, query } = input.scope;
        return await prepareBulkMailJob({
          ...input,
          ...identity,
          autoStart:
            intent === "apply" &&
            !isBulkMailQuarantine(input.action) &&
            (folder !== "all" || labelId !== undefined || query !== ""),
          maxAutoStartMatched:
            mcpClientId === undefined
              ? MAX_ASSISTANT_AUTO_START_MATCHES
              : MAX_CONNECTED_APP_AUTO_START_MATCHES,
        });
      }),
    stop: async (input: z.output<typeof jobKey>) =>
      await run("stop_bulk_mail", async () => {
        const { controlBulkMailJob } = await import("../mail/bulk-job-service");
        return await controlBulkMailJob({
          ...input,
          ...identity,
          operation: "stop",
        });
      }),
  };
};

const toMcpResult = (output: BulkMailToolResult): ActionResult => {
  if (output.status === "error") {
    return {
      content: [
        {
          text: output.webUrl
            ? `${output.error} ${output.webUrl}`
            : output.error,
          type: "text",
        },
      ],
      isError: true,
      ...(output.webUrl
        ? { structuredContent: { error: output.error, webUrl: output.webUrl } }
        : {}),
    };
  }
  const structuredContent = { result: output.job };
  return {
    content: [{ text: JSON.stringify(structuredContent), type: "text" }],
    structuredContent,
  };
};

export const registerBulkMailTools = (
  registrar: AccountActionRegistrar,
  actor: BulkMailActor & { mcpClientId: string; mcpConsentId: string }
) => {
  const actions = createBulkMailActions(actor);
  registrar.registerTool(
    "prepare_bulk_mail",
    bulkMailTools.prepare_bulk_mail,
    async (input) => toMcpResult(await actions.prepare(input))
  );
  registrar.registerTool(
    "get_bulk_mail_status",
    bulkMailTools.get_bulk_mail_status,
    async (input) => toMcpResult(await actions.getStatus(input))
  );
  registrar.registerTool(
    "stop_bulk_mail",
    bulkMailTools.stop_bulk_mail,
    async (input) => toMcpResult(await actions.stop(input))
  );
};
