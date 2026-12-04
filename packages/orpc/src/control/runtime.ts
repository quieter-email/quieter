import { createRouterClient, ORPCError } from "@orpc/server";
import { reportError } from "@quieter/observability";
import { z } from "zod";

import type { RouterOutputs } from "../client";
import {
  authenticateControlRequest,
  createControlAuthorizer,
} from "./authority";
import type {
  ControlAccess,
  ControlAuthorizationServices,
  ControlSession,
} from "./authority";
import {
  controlContracts,
  controlDiscoveryOutputSchema,
  toControlMailMessage,
} from "./contracts";
import type { ControlRequest, ControlResult } from "./contracts";
import { createControlOpenApiDocument } from "./openapi";
import { controlOperations } from "./registry";
import type {
  ControlOperationId,
  ControlScope,
  ControlTarget,
} from "./registry";

export const controlReadOperationIdSchema = z.enum([
  "automation.read",
  "mailboxes.list",
  "mail.search",
  "mail.read_thread",
  "calendar.accounts",
  "calendar.list",
  "calendar.events",
  "calendar.event",
  "connectors.list",
  "organization.read",
  "settings.read",
]);

export type ControlReadOperationId = z.infer<
  typeof controlReadOperationIdSchema
>;

export type ControlRequestContext = {
  headers: Headers;
  responseHeaders?: Headers;
  scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  signal?: AbortSignal;
};

type ControlReadResults = {
  "automation.read": ControlResult<"automation.read">;
  "calendar.accounts": RouterOutputs["calendar"]["accounts"];
  "calendar.event": RouterOutputs["calendar"]["event"];
  "calendar.events": RouterOutputs["calendar"]["events"];
  "calendar.list": RouterOutputs["calendar"]["calendars"];
  "connectors.list": ControlResult<"connectors.list">;
  "mail.read_thread": RouterOutputs["mail"]["getThread"];
  "mail.search": RouterOutputs["mail"]["listThreads"];
  "mailboxes.list": RouterOutputs["mail"]["listMailboxes"];
  "organization.read": ControlResult<"organization.read">;
  "settings.read": RouterOutputs["accountPreferences"]["get"];
};

export type ControlReadServices = {
  [Operation in ControlReadOperationId]: (input: {
    access: ControlAccess;
    context: ControlRequestContext;
    parameters: ControlRequest<Operation>;
  }) => Promise<ControlReadResults[Operation]>;
};

type ReadAudit = (event: {
  actor: ControlSession;
  operation:
    | ControlReadOperationId
    | "control.discover"
    | "control.unsupported";
  outcome: "denied" | "failed" | "succeeded";
  target?: ControlTarget;
}) => Promise<void>;

const recordReadAudit: ReadAudit = async ({
  actor,
  operation,
  outcome,
  target,
}) => {
  const [{ db }, { managementReadAuditEvent }] = await Promise.all([
    import("@quieter/database/client"),
    import("@quieter/database/schema"),
  ]);
  await db.insert(managementReadAuditEvent).values({
    actorUserId: actor.userId,
    connectionId: target?.kind === "calendar" ? target.connectionId : undefined,
    credentialId: actor.sessionId,
    id: crypto.randomUUID(),
    mailboxId: target?.kind === "mailbox" ? target.mailboxId : undefined,
    operation,
    organizationId:
      target?.kind === "mailbox" || target?.kind === "organization"
        ? target.organizationId
        : undefined,
    outcome,
  });
};

const createRequestClient = async (context: ControlRequestContext) => {
  const [{ createOrpcContext }, { appRouter }] = await Promise.all([
    import("../context"),
    import("../routers/index"),
  ]);
  return createRouterClient(appRouter, {
    context: {
      ...createOrpcContext({
        headers: context.headers,
        scheduleBackgroundTask: context.scheduleBackgroundTask,
      }),
      resHeaders: context.responseHeaders,
      signal: context.signal,
    },
  });
};

const applicationServices: ControlReadServices = {
  "automation.read": async ({ context, parameters }) => {
    const client = await createRequestClient(context);
    const { canRun, canSaveDraft, setting, shared } =
      await client.mailAgent.get({
        mailboxId: parameters.mailboxId,
      });
    return {
      canRun,
      canSaveDraft,
      enabled: setting.enabled,
      shared,
      version: setting.version,
    };
  },
  "calendar.accounts": async ({ context }) => {
    const client = await createRequestClient(context);
    return await client.calendar.accounts();
  },
  "calendar.event": async ({ context, parameters }) => {
    const client = await createRequestClient(context);
    return await client.calendar.event(parameters);
  },
  "calendar.events": async ({ context, parameters }) => {
    const client = await createRequestClient(context);
    return await client.calendar.events(parameters);
  },
  "calendar.list": async ({ context, parameters }) => {
    const client = await createRequestClient(context);
    return await client.calendar.calendars(parameters);
  },
  "connectors.list": async ({ context }) => {
    const client = await createRequestClient(context);
    return controlContracts["connectors.list"].output.parse(
      await client.connectors.list()
    );
  },
  "mail.read_thread": async ({ access, context, parameters }) => {
    const { queriesMailOperations } = await import("../mail/queries");
    return await queriesMailOperations.getThread({
      context: {
        resHeaders: context.responseHeaders,
        scheduleBackgroundTask: context.scheduleBackgroundTask,
        signal: context.signal,
        userId: access.userId,
      },
      input: parameters,
      reader: { kind: "management" },
    });
  },
  "mail.search": async ({ context, parameters }) => {
    const client = await createRequestClient(context);
    return await client.mail.listThreads(parameters);
  },
  "mailboxes.list": async ({ context }) => {
    const client = await createRequestClient(context);
    return await client.mail.listMailboxes();
  },
  "organization.read": async ({ access, parameters }) => {
    const { assertUserOrganizationMember, hasOrganizationManagerRole } =
      await import("../mail-domain/service");
    const { role } = await assertUserOrganizationMember({
      organizationId: parameters.organizationId,
      userId: access.userId,
    });
    return {
      canManageSettings: hasOrganizationManagerRole(role),
      organizationId: parameters.organizationId,
    };
  },
  "settings.read": async ({ context }) => {
    const client = await createRequestClient(context);
    return await client.accountPreferences.get();
  },
};

const parseControlParameters = <Schema extends z.ZodType>(
  schema: Schema,
  input: unknown
): z.output<Schema> => {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Invalid management request.",
    });
  }
  return parsed.data;
};

export const createControlReadRuntime = (
  options: {
    audit?: ReadAudit;
    authorizationServices?: ControlAuthorizationServices;
    discoveryOperations?: readonly ControlOperationId[];
    policy?: {
      operations: readonly ControlOperationId[];
      scopes: readonly ControlScope[];
    };
    services?: Partial<ControlReadServices>;
  } = {}
) => {
  const operations = controlReadOperationIdSchema.options.filter(
    (operation) =>
      options.policy === undefined ||
      options.policy.operations.includes(operation)
  );
  const scopes =
    options.policy?.scopes ??
    controlOperations
      .filter(
        ({ id }) =>
          operations.some((operation) => operation === id) ||
          options.discoveryOperations?.includes(id) === true
      )
      .map((operation) => operation.scope);
  const policy = {
    operations: [...operations, ...(options.discoveryOperations ?? [])],
    scopes,
  };
  const authorizer = createControlAuthorizer(
    policy,
    options.authorizationServices
  );
  const services = { ...applicationServices, ...options.services };
  const audit =
    options.audit ??
    (options.authorizationServices === undefined ? recordReadAudit : undefined);
  const withAudit = async <Result>(input: {
    context: ControlRequestContext;
    operation: Parameters<ReadAudit>[0]["operation"];
    target: ControlTarget;
    execute: (actor: ControlSession) => Promise<Result>;
  }) => {
    input.context.signal?.throwIfAborted();
    const actor = await authenticateControlRequest(
      input.context.headers,
      options.authorizationServices
    );
    let result: Result;
    try {
      result = await input.execute(actor);
      input.context.signal?.throwIfAborted();
    } catch (error) {
      const denied = error instanceof ORPCError && error.status < 500;
      try {
        await audit?.({
          actor,
          operation: input.operation,
          outcome: denied ? "denied" : "failed",
        });
      } catch {
        reportError(new Error("Management read audit failed."));
      }
      throw error;
    }
    await audit?.({
      actor,
      operation: input.operation,
      outcome: "succeeded",
      target: input.target,
    });
    return result;
  };
  const run = async (input: {
    context: ControlRequestContext;
    operation: ControlReadOperationId;
    read: (access: ControlAccess) => Promise<unknown>;
    target: ControlTarget;
  }): Promise<unknown> =>
    await withAudit({
      ...input,
      execute: async (actor) => {
        const access = await authorizer.authorizeSession({ ...input, actor });
        return controlContracts[input.operation].output.parse(
          await input.read(access)
        );
      },
    });
  return {
    discover: async (input: {
      context: ControlRequestContext;
      target: ControlTarget;
    }) =>
      await withAudit({
        ...input,
        execute: async (actor) =>
          controlDiscoveryOutputSchema.parse({
            operations: await authorizer.discoverSession({
              actor,
              target: input.target,
            }),
          }),
        operation: "control.discover",
      }),
    execute: async (input: {
      context: ControlRequestContext;
      operation: string;
      parameters: unknown;
    }): Promise<unknown> => {
      const selected = controlReadOperationIdSchema.safeParse(input.operation);
      if (!selected.success || !operations.includes(selected.data)) {
        return await withAudit({
          context: input.context,
          execute: () => {
            throw new ORPCError("UNSUPPORTED_OPERATION", {
              message: "This management operation is not available.",
              status: 404,
            });
          },
          operation: "control.unsupported",
          target: { kind: "user" },
        });
      }
      const operation = selected.data;
      const { context } = input;
      switch (operation) {
        case "automation.read": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) =>
              await services[operation]({ access, context, parameters }),
            target: {
              kind: "mailbox",
              mailboxId: parameters.mailboxId,
              organizationId: parameters.organizationId,
            },
          });
        }
        case "organization.read": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) =>
              await services[operation]({ access, context, parameters }),
            target: {
              kind: "organization",
              organizationId: parameters.organizationId,
            },
          });
        }
        case "connectors.list":
        case "settings.read":
        case "mailboxes.list": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) =>
              await services[operation]({ access, context, parameters }),
            target: { kind: "user" },
          });
        }
        case "mail.search": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) => {
              const page = await services[operation]({
                access,
                context,
                parameters,
              });
              return {
                ...page,
                messages: page.messages.map((message) =>
                  toControlMailMessage({
                    mailboxId: parameters.mailboxId,
                    message,
                  })
                ),
              };
            },
            target: {
              kind: "mailbox",
              mailboxId: parameters.mailboxId,
              organizationId: parameters.organizationId,
            },
          });
        }
        case "mail.read_thread": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) => {
              const thread = await services[operation]({
                access,
                context,
                parameters,
              });
              return {
                ...thread,
                messages: thread.messages.map((message) =>
                  toControlMailMessage({
                    mailboxId: parameters.mailboxId,
                    message,
                  })
                ),
              };
            },
            target: {
              kind: "mailbox",
              mailboxId: parameters.mailboxId,
              organizationId: parameters.organizationId,
            },
          });
        }
        case "calendar.accounts": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) =>
              await services[operation]({ access, context, parameters }),
            target: { kind: "user" },
          });
        }
        case "calendar.list": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) =>
              await services[operation]({ access, context, parameters }),
            target: { connectionId: parameters.connectionId, kind: "calendar" },
          });
        }
        case "calendar.events": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) =>
              await services[operation]({ access, context, parameters }),
            target: { connectionId: parameters.connectionId, kind: "calendar" },
          });
        }
        case "calendar.event": {
          const parameters = parseControlParameters(
            controlContracts[operation].input,
            input.parameters
          );
          return await run({
            context,
            operation,
            read: async (access) =>
              await services[operation]({ access, context, parameters }),
            target: { connectionId: parameters.connectionId, kind: "calendar" },
          });
        }
        default: {
          const exhaustive: never = operation;
          throw new ORPCError("UNSUPPORTED_OPERATION", {
            cause: exhaustive,
            status: 404,
          });
        }
      }
    },
    openApi: async (context: ControlRequestContext) => {
      await authorizer.discover({
        headers: context.headers,
        target: { kind: "user" },
      });
      const selected = operations.filter((operation) =>
        controlOperations.some(
          (candidate) =>
            candidate.id === operation && scopes.includes(candidate.scope)
        )
      );
      return createControlOpenApiDocument({ operations: selected });
    },
  };
};

export type ControlReadRuntime = ReturnType<typeof createControlReadRuntime>;
