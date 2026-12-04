import {
  createMcpHandler,
  McpServer,
  ProtocolError,
} from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { ORPCError } from "@orpc/server";
import { createControlApplicationRuntime } from "@quieter/orpc/control/application-runtime";
import type { ControlApplicationRuntime } from "@quieter/orpc/control/application-runtime";
import type { controlDiscoveryOutputSchema } from "@quieter/orpc/control/contracts";
import { controlContracts } from "@quieter/orpc/control/contracts";
import {
  controlMutationActionSchema,
  controlMutationPrepareSchema,
  controlMutationReviewSchema,
} from "@quieter/orpc/control/mutation-contracts";
import {
  CONTROL_API_VERSION,
  CONTROL_API_VERSION_HEADER,
} from "@quieter/orpc/control/openapi";
import {
  controlOperationIdSchema,
  controlTargetSchema,
} from "@quieter/orpc/control/registry";
import type { ControlTarget } from "@quieter/orpc/control/registry";
import { controlReadOperationIdSchema } from "@quieter/orpc/control/runtime";
import type {
  ControlReadRuntime,
  ControlRequestContext,
} from "@quieter/orpc/control/runtime";
import {
  controlFailure,
  maxControlRequestBytes,
  readControlJson,
} from "@quieter/orpc/control/transport";
import { z } from "zod";

export const MANAGEMENT_MCP_TARGET_HEADER = "Quieter-Control-Target";

type ManagementRuntime = ControlReadRuntime | ControlApplicationRuntime;
type ManagementMcpOptions = {
  reportError?: (error: Error) => void;
  runtime?: ManagementRuntime;
  scheduleBackgroundTask?: (task: Promise<unknown>) => void;
};

const runtime = createControlApplicationRuntime();
const settingsOperation = "organization.settings.update";
const settingsActionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("prepare"),
    parameters: controlMutationPrepareSchema,
  }),
  controlMutationActionSchema.extend({ action: z.literal("review") }),
  controlMutationActionSchema.extend({ action: z.literal("cancel") }),
  z.strictObject({
    action: z.literal("execute"),
    parameters: controlContracts[settingsOperation].input,
  }),
]);
const descriptions = {
  "automation.read":
    "Read the availability and current status of your mailbox automation.",
  "calendar.accounts": "List accessible calendar accounts.",
  "calendar.event": "Read one event in the selected calendar account.",
  "calendar.events": "Read events in the selected calendar account.",
  "calendar.list": "List calendars in the selected calendar account.",
  "connectors.list": "List integration availability for your account.",
  "mail.read_thread": "Read a thread in the selected mailbox.",
  "mail.search": "Search the selected mailbox with optional paging.",
  "mailboxes.list": "List accessible mailboxes.",
  "organization.read": "Read your current access to the selected team.",
  "organization.settings.update":
    "Prepare and apply browser-approved tracking settings.",
  "settings.read": "Read your time and calendar display preferences.",
} satisfies Record<
  z.infer<typeof controlReadOperationIdSchema> | typeof settingsOperation,
  string
>;

type DiscoverableOperation = z.output<
  typeof controlDiscoveryOutputSchema
>["operations"][number] & {
  id: keyof typeof descriptions;
};

const buildManagementMcpServer = (input: {
  available: z.output<typeof controlDiscoveryOutputSchema>["operations"];
  context: ControlRequestContext;
  executor: ManagementRuntime;
  reportError: ManagementMcpOptions["reportError"];
  target: ControlTarget;
}): McpServer => {
  const server = new McpServer(
    {
      name: "quieter-management",
      title: "Quieter Management",
      version: "1.0.0",
    },
    {
      instructions:
        "Discover the selected target's operations, request their schemas when needed, then run an operation with its complete input. Mailbox, calendar and team requests stay within the selected target. Team settings changes require approval in Quieter before execution.",
    }
  );
  const operations = input.available.flatMap<DiscoverableOperation>(
    (operation) => {
      if (operation.target !== input.target.kind) {
        return [];
      }
      const selected = controlReadOperationIdSchema.safeParse(operation.id);
      if (selected.success && operation.effect.kind === "read") {
        return [{ ...operation, id: selected.data }];
      }
      if ("prepare" in input.executor && operation.id === settingsOperation) {
        return [{ ...operation, id: settingsOperation }];
      }
      return [];
    }
  );
  const toolFailure = (error: unknown): CallToolResult => {
    const failure = controlFailure({ ...input, error });
    const structuredContent = { error: failure.error };
    return {
      content: [{ text: JSON.stringify(structuredContent), type: "text" }],
      isError: true,
      structuredContent,
    };
  };
  const annotations = {
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
    readOnlyHint: true,
  };
  server.registerTool(
    "discover_operations",
    {
      annotations,
      description:
        "List currently authorized operations for the selected target. Supply schemaOperationIds to load the exact shared input and output schemas.",
      inputSchema: z.strictObject({
        schemaOperationIds: z
          .array(controlOperationIdSchema)
          .max(20)
          .optional(),
      }),
      title: "Discover management operations",
    },
    ({ schemaOperationIds = [] }): CallToolResult => {
      try {
        if (
          schemaOperationIds.some(
            (id) => !operations.some((operation) => operation.id === id)
          )
        ) {
          throw new ORPCError("UNSUPPORTED_OPERATION", { status: 404 });
        }
        const structuredContent = {
          operations: operations.map((operation) => ({
            ...operation,
            description: descriptions[operation.id],
            tool:
              operation.effect.kind === "read"
                ? "run_operation"
                : "change_team_settings",
            ...(schemaOperationIds.includes(operation.id)
              ? {
                  inputSchema: z.toJSONSchema(
                    operation.id === settingsOperation
                      ? settingsActionSchema
                      : controlContracts[operation.id].input,
                    { io: "input" }
                  ),
                  outputSchema: z.toJSONSchema(
                    operation.id === settingsOperation
                      ? z.union([
                          controlMutationReviewSchema,
                          controlContracts[settingsOperation].output,
                        ])
                      : controlContracts[operation.id].output
                  ),
                }
              : {}),
          })),
        };
        return {
          content: [{ text: JSON.stringify(structuredContent), type: "text" }],
          structuredContent,
        };
      } catch (error) {
        return toolFailure(error);
      }
    }
  );
  server.registerTool(
    "run_operation",
    {
      annotations,
      description:
        "Run one currently authorized read operation using its complete shared input. Discover its schema first. Parameters must match the selected target's mailbox and organization or calendar account connection. Returns the current application result, including mail source links and paging metadata.",
      inputSchema: z.strictObject({
        operation: controlReadOperationIdSchema,
        parameters: z.unknown(),
      }),
      title: "Read management information",
    },
    async ({ operation, parameters }): Promise<CallToolResult> => {
      try {
        if (!operations.some((candidate) => candidate.id === operation)) {
          throw new ORPCError("UNSUPPORTED_OPERATION", { status: 404 });
        }
        const parsed = controlContracts[operation].input.safeParse(parameters);
        if (!parsed.success) {
          throw new ORPCError("BAD_REQUEST");
        }
        const values = parsed.data;
        if (
          (input.target.kind === "mailbox" &&
            (!("mailboxId" in values) ||
              !("organizationId" in values) ||
              values.mailboxId !== input.target.mailboxId ||
              values.organizationId !== input.target.organizationId)) ||
          (input.target.kind === "calendar" &&
            (!("connectionId" in values) ||
              values.connectionId !== input.target.connectionId)) ||
          (input.target.kind === "organization" &&
            (!("organizationId" in values) ||
              values.organizationId !== input.target.organizationId))
        ) {
          throw new ORPCError("FORBIDDEN");
        }
        const result = await input.executor.execute({
          context: input.context,
          operation,
          parameters: values,
        });
        const structuredContent = { operation, result };
        return {
          content: [{ text: JSON.stringify(structuredContent), type: "text" }],
          structuredContent,
        };
      } catch (error) {
        return toolFailure(error);
      }
    }
  );
  const { context, executor, target } = input;
  if (
    operations.some(({ id }) => id === settingsOperation) &&
    target.kind === "organization" &&
    "prepare" in executor
  ) {
    server.registerTool(
      "change_team_settings",
      {
        annotations: {
          destructiveHint: false,
          idempotentHint: true,
          readOnlyHint: false,
        },
        description:
          "Prepare an exact tracking settings change. Open the returned review link in Quieter to approve it. Review or cancel by approval ID. To apply an approved change, execute with its original settings, approval ID and idempotency key.",
        inputSchema: settingsActionSchema,
        title: "Change team tracking settings",
      },
      async (action): Promise<CallToolResult> => {
        try {
          const { organizationId } = target;
          let result: unknown;
          if (action.action === "review" || action.action === "cancel") {
            result = await executor[action.action]({
              context,
              id: action.id,
              organizationId,
            });
          } else {
            if (action.parameters.organizationId !== organizationId) {
              throw new ORPCError("FORBIDDEN");
            }
            result =
              action.action === "prepare"
                ? await executor.prepare({
                    context,
                    parameters: action.parameters,
                  })
                : await executor.execute({
                    context,
                    operation: settingsOperation,
                    parameters: action.parameters,
                  });
          }
          const structuredContent = { operation: settingsOperation, result };
          return {
            content: [
              { text: JSON.stringify(structuredContent), type: "text" },
            ],
            structuredContent,
          };
        } catch (error) {
          return toolFailure(error);
        }
      }
    );
  }
  return server;
};

const expectedTransportErrorPrefixes = [
  "Bad Request",
  "Conflict",
  "Failed to write to the response stream",
  "Invalid Request",
  "Method not allowed",
  "Not Acceptable",
  "Parse error",
  "Rejected inbound request",
  "Rejected 2025-era request",
  "Session not found",
  "subscriptions/listen refused",
  "Unsupported Media Type",
  "Unsupported protocol version",
];

export const handleManagementMcpRequest = async (
  request: Request,
  options: ManagementMcpOptions = {}
): Promise<Response> => {
  const headers = new Headers({
    [CONTROL_API_VERSION_HEADER]: CONTROL_API_VERSION,
    "cache-control": "private, no-store",
  });
  const context: ControlRequestContext = {
    headers: new Headers(request.headers),
    responseHeaders: headers,
    scheduleBackgroundTask: options.scheduleBackgroundTask,
    signal: request.signal,
  };
  try {
    request.signal.throwIfAborted();
    if (
      request.headers.get(CONTROL_API_VERSION_HEADER)?.trim() !==
      CONTROL_API_VERSION
    ) {
      throw new ORPCError("BAD_REQUEST");
    }
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== new URL(request.url).origin) {
      throw new ORPCError("FORBIDDEN");
    }
    if (request.method !== "POST") {
      headers.set("allow", "POST");
      return Response.json(
        {
          error: {
            code: "BAD_REQUEST",
            message: "This request method is not supported.",
          },
        },
        { headers, status: 405 }
      );
    }
    let rawTarget: unknown;
    try {
      rawTarget = JSON.parse(
        request.headers.get(MANAGEMENT_MCP_TARGET_HEADER) ?? ""
      );
    } catch {
      throw new ORPCError("BAD_REQUEST");
    }
    const selected = controlTargetSchema.safeParse(rawTarget);
    if (!selected.success) {
      throw new ORPCError("BAD_REQUEST");
    }
    const target = selected.data;
    const executor = options.runtime ?? runtime;
    const discovery = await executor.discover({ context, target });
    const parsedBody = await readControlJson(request);
    const handler = createMcpHandler(
      () =>
        buildManagementMcpServer({
          available: discovery.operations,
          context,
          executor,
          reportError: options.reportError,
          target,
        }),
      {
        maxRequestBodySize: maxControlRequestBytes,
        // This endpoint buffers single exchanges and must never retain a subscription stream.
        maxSubscriptions: 0,
        onerror: (error) => {
          if (
            !(error instanceof ProtocolError) &&
            !(error instanceof SyntaxError) &&
            !(error instanceof z.ZodError) &&
            !expectedTransportErrorPrefixes.some((prefix) =>
              error.message.startsWith(prefix)
            )
          ) {
            options.reportError?.(
              new Error("Unexpected management MCP transport failure.")
            );
          }
        },
      }
    );
    try {
      const response = await handler.fetch(request, { parsedBody });
      // Buffer the single exchange so session refresh and retry headers set by reads reach the client.
      const body = await response.arrayBuffer();
      request.signal.throwIfAborted();
      const responseHeaders = new Headers(response.headers);
      for (const [name, value] of headers) {
        responseHeaders.set(name, value);
      }
      return new Response(body.byteLength === 0 ? null : body, {
        headers: responseHeaders,
        status: response.status,
        statusText: response.statusText,
      });
    } finally {
      await handler.close();
    }
  } catch (error) {
    const failure = controlFailure({
      context,
      error,
      reportError: options.reportError,
    });
    return Response.json(
      { error: failure.error },
      { headers, status: failure.status }
    );
  }
};
