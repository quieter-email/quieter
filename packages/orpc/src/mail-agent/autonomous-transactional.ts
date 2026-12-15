import { isDeepStrictEqual } from "node:util";

import { ORPCError } from "@orpc/server";
import type { ActionSpecification } from "@quieter/ai/action-specification";
import { recipientSuppressionQuerySchema } from "@quieter/mail/delivery";
import { sendIdempotencyKeySchema } from "@quieter/mail/public-api";
import { sendMessageInputSchema } from "@quieter/mail/send";
import { z } from "zod";

import type {
  AccountActionRegistrar,
  ActionResult,
} from "../account-actions/contracts";
import type { TransactionalMailAccess } from "../account-actions/transactional-access";
import { registerTransactionalMailDeliveryTools } from "../account-actions/transactional-delivery";
import { registerTransactionalMailSendTool } from "../account-actions/transactional-send";
import { hashRequest } from "../request-hash";
import {
  assertAutonomousRecipients,
  checkSource,
  getInstructionRecipients,
} from "./autonomous-send";
import type { AutonomousContext, AutonomousTool } from "./autonomous-tools";

export const autonomousTransactionalCapabilities = {
  transactional_add_suppression: {
    description:
      "Block the team from sending to a single address explicitly named in the saved instruction.",
    effect: "write",
  },
  transactional_get_delivery: {
    description:
      "Read a transactional message's delivery history and recipient statuses using its message ID.",
    effect: "read",
  },
  transactional_get_send_status: {
    description:
      "Check the status of a transactional email by its original idempotency key.",
    effect: "read",
  },
  transactional_list_suppressions: {
    description: "List the team's blocked recipients or check one address.",
    effect: "read",
  },
  transactional_send_email: {
    description:
      "Send a plain-text transactional email from an explicitly named verified team address to the saved recipients. Only use when the instruction requests a transactional send.",
    effect: "send",
  },
} satisfies Record<string, Pick<AutonomousTool, "description" | "effect">>;

type TransactionalToolId = keyof typeof autonomousTransactionalCapabilities;
type TransactionalContext = AutonomousContext & {
  automation: NonNullable<ActionSpecification["automation"]>;
};

const sendSchema = z.strictObject({
  subject: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .regex(/^[^\r\n]+$/u),
  text: z.string().trim().min(1).max(8000),
});
const recipientSchema = z.strictObject({ recipient: z.email().max(254) });

const schemas = {
  transactional_add_suppression: recipientSchema,
  transactional_get_delivery: z.strictObject({
    messageId: z.string().trim().min(1).max(512),
  }),
  transactional_get_send_status: z.strictObject({
    idempotencyKey: sendIdempotencyKeySchema,
  }),
  transactional_list_suppressions: recipientSuppressionQuerySchema.strict(),
  transactional_send_email: sendSchema,
} satisfies Record<TransactionalToolId, z.ZodObject>;

const toolName = z.object(schemas).keyof();

const prepareTransactionalRequest = (
  input: TransactionalContext,
  id: TransactionalToolId,
  args: Record<string, unknown>
) => {
  const { automation, organizationId } = input;
  if (!organizationId || organizationId !== automation.organizationId) {
    throw new ORPCError("FORBIDDEN", {
      message: "This action no longer belongs to the same team.",
    });
  }
  const addresses = getInstructionRecipients(input.instruction);
  if (id === "transactional_send_email") {
    const { transactionalFrom: from, sendTo: to } = automation;
    if (
      !from ||
      !addresses.includes(from.toLowerCase()) ||
      !to.length ||
      to.some(
        (address) =>
          !addresses.includes(address.toLowerCase()) ||
          address.toLowerCase() === from.toLowerCase()
      )
    ) {
      throw new ORPCError("FORBIDDEN", {
        message: "Include the exact sender and recipients in the saved action.",
      });
    }
    assertAutonomousRecipients(input, to);
    const message = {
      ...sendSchema.parse(args),
      from,
      headers: {
        "Auto-Submitted": "auto-generated",
        "X-Quieter-Rule-Forwarded": "action",
      },
      idempotencyKey: hashRequest({
        id,
        mailboxId: input.mailboxId,
        organizationId,
        runId: input.runId,
      }),
      openTracking: false,
      to,
    };
    return {
      payload: {
        message: sendMessageInputSchema.parse(message),
        organizationId,
      },
      request: { ...message, organizationId },
    };
  }
  if (
    id === "transactional_add_suppression" &&
    !addresses.includes(recipientSchema.parse(args).recipient.toLowerCase())
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "Only an address named in the saved action can be blocked.",
    });
  }
  const request = { ...schemas[id].parse(args), organizationId };
  return { payload: request, request };
};

const getTransactionalOperation = (
  input: TransactionalContext,
  id: TransactionalToolId,
  { payload, request }: ReturnType<typeof prepareTransactionalRequest>
) => {
  const capability = autonomousTransactionalCapabilities[id];
  const access: TransactionalMailAccess = {
    confirmChange: async (change) => {
      if (
        change.action !== id ||
        change.effect !== capability.effect ||
        !isDeepStrictEqual(change.payload, payload)
      ) {
        throw new ORPCError("FORBIDDEN", {
          message: "The requested change no longer matches this action.",
        });
      }
      await input.assertActive();
      return null;
    },
    userId: input.context.userId,
  };
  const operations = new Map<string, () => Promise<ActionResult>>();
  const registrar: AccountActionRegistrar = {
    registerTool: (registered, config, handler) => {
      if (
        registered === id &&
        config.annotations.destructiveHint !== true &&
        config.annotations.readOnlyHint === (capability.effect === "read")
      ) {
        const parsed = config.inputSchema.parse(request);
        operations.set(registered, async () => await handler(parsed));
      }
    },
  };
  if (capability.effect === "send") {
    registerTransactionalMailSendTool(registrar, access);
  } else {
    registerTransactionalMailDeliveryTools(registrar, access);
  }
  const operation = operations.get(id);
  if (!operation) {
    throw new ORPCError("FORBIDDEN", {
      message: "This action is unavailable.",
    });
  }
  return async () => {
    const result = await operation();
    if (result.isError === true || !result.structuredContent) {
      throw new ORPCError("BAD_REQUEST", {
        message: result.content[0]?.text ?? "This action did not complete.",
      });
    }
    return result.structuredContent;
  };
};

export const createAutonomousTransactionalTools = (
  input: TransactionalContext
): AutonomousTool[] => {
  if (
    !input.organizationId ||
    input.organizationId !== input.automation.organizationId
  ) {
    return [];
  }
  return input.automation.tools.flatMap(({ id }) => {
    const name = toolName.safeParse(id).data;
    if (!name) {
      return [];
    }
    const capability = autonomousTransactionalCapabilities[name];
    const schema = schemas[name];
    const tool: AutonomousTool = {
      ...capability,
      id,
      prepare: (args) => {
        const { payload, request } = prepareTransactionalRequest(
          input,
          name,
          args
        );
        const execute = getTransactionalOperation(input, name, {
          payload,
          request,
        });
        if (capability.effect === "send") {
          return {
            preflight: async () => {
              await checkSource(input, "send");
              return execute;
            },
            review: payload,
          };
        }
        return { execute, review: payload };
      },
      schema,
    };
    return [tool];
  });
};
