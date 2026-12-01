import { ORPCError } from "@orpc/server";
import {
  messageDeliverySchema,
  recipientSuppressionListSchema,
  recipientSuppressionQuerySchema,
  sendOperationSchema,
} from "@quieter/mail/delivery";
import { sendIdempotencyKeySchema } from "@quieter/mail/public-api";
import { z } from "zod";

import { authorizeAccountChange, mcpAuthorizationSchema } from "./approval";
import type { AccountActionRegistrar } from "./contracts";
import {
  assertTransactionalTeamAccess,
  runTransactionalTool,
  transactionalOrganizationIdSchema,
  transactionalToolError,
} from "./transactional-access";
import type { TransactionalMailAccess } from "./transactional-access";

const readAnnotations = {
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: true,
};

const suppressionRecipientSchema = z.strictObject({
  organizationId: transactionalOrganizationIdSchema,
  recipient: z.string().trim().pipe(z.email().max(320)),
});

const addSuppressionToolName = "transactional_add_suppression";
const removeSuppressionToolName = "transactional_remove_suppression";

export const registerTransactionalMailDeliveryTools = (
  registrar: AccountActionRegistrar,
  access: TransactionalMailAccess
) => {
  const teamSchema = z.strictObject(
    "organizationId" in access
      ? {}
      : { organizationId: transactionalOrganizationIdSchema }
  );
  const resolveReadTeam = async (
    args: { organizationId?: unknown },
    requireApiKeys: boolean
  ): Promise<string> => {
    if ("organizationId" in access) {
      return access.organizationId;
    }
    if (typeof args.organizationId !== "string") {
      throw new ORPCError("BAD_REQUEST", { message: "Specify a team ID." });
    }
    await assertTransactionalTeamAccess({
      organizationId: args.organizationId,
      requireApiKeys,
      userId: access.userId,
    });
    return args.organizationId;
  };

  registrar.registerTool(
    "transactional_get_delivery",
    {
      annotations: readAnnotations,
      description:
        "Read recipient statuses and delivery events for a sent transactional message.",
      inputSchema: teamSchema.extend({
        messageId: z
          .string()
          .trim()
          .min(1)
          .describe("Message ID returned by the send tool."),
      }),
      title: "Get transactional delivery status",
    },
    async (args) =>
      await runTransactionalTool(
        access,
        "transactional-mail-mcp-delivery",
        "Could not load message delivery status.",
        async () => {
          const organizationId = await resolveReadTeam(args, true);
          const { getOrganizationMailDelivery } =
            await import("../organization-mail-delivery");
          const delivery = await getOrganizationMailDelivery({
            organizationId,
            providerMessageId: args.messageId,
            transactionalOnly: true,
          });
          if (delivery === null) {
            return transactionalToolError("Message not found.");
          }
          const data = messageDeliverySchema.parse(delivery);
          return {
            content: [{ text: JSON.stringify(data), type: "text" }],
            structuredContent: data,
          };
        }
      )
  );

  registrar.registerTool(
    "transactional_get_send_status",
    {
      annotations: readAnnotations,
      description:
        "Look up a transactional send by its original idempotency key. A pending or unknown send may still be accepted.",
      inputSchema: teamSchema.extend({
        idempotencyKey: sendIdempotencyKeySchema,
      }),
      title: "Get transactional send status",
    },
    async (args) =>
      await runTransactionalTool(
        access,
        "transactional-mail-mcp-send-status",
        "Could not load the send status.",
        async () => {
          const organizationId = await resolveReadTeam(args, true);
          const { getTransactionalSendOperation } =
            await import("../organization-mail-delivery");
          const operation = await getTransactionalSendOperation({
            idempotencyKey: args.idempotencyKey,
            organizationId,
          });
          if (operation === null) {
            return transactionalToolError("Send operation not found.");
          }
          const data = sendOperationSchema.parse(operation);
          return {
            content: [{ text: JSON.stringify(data), type: "text" }],
            structuredContent: data,
          };
        }
      )
  );

  registrar.registerTool(
    "transactional_list_suppressions",
    {
      annotations: readAnnotations,
      description:
        "List the team's blocked recipients, most recent first. Supply a recipient for an exact match or nextCursor from a previous page to continue.",
      inputSchema: teamSchema.extend(recipientSuppressionQuerySchema.shape),
      title: "List recipient suppressions",
    },
    async (args) =>
      await runTransactionalTool(
        access,
        "transactional-mail-mcp-suppressions",
        "Could not load recipient suppressions.",
        async () => {
          const organizationId = await resolveReadTeam(args, false);
          const { listOrganizationMailRecipientSuppressionPage } =
            await import("../organization-mail-delivery");
          const page = await listOrganizationMailRecipientSuppressionPage({
            cursor: args.cursor,
            limit: args.limit,
            organizationId,
            recipient: args.recipient,
            transactionalSourceOnly: "organizationId" in access,
          });
          const data = recipientSuppressionListSchema.parse(page);
          return {
            content: [{ text: JSON.stringify(data), type: "text" }],
            structuredContent: data,
          };
        }
      )
  );

  if ("organizationId" in access) {
    return;
  }

  registrar.registerTool(
    addSuppressionToolName,
    {
      annotations: {
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
        readOnlyHint: false,
      },
      description:
        "Block the team from sending outbound mail to one exact address.",
      inputSchema: suppressionRecipientSchema,
      title: "Add a recipient suppression",
    },
    async (args) =>
      await runTransactionalTool(
        access,
        "transactional-mail-mcp-add-suppression",
        "Could not add the recipient suppression.",
        async () => {
          await assertTransactionalTeamAccess({
            organizationId: args.organizationId,
            requireApiKeys: false,
            userId: access.userId,
          });
          const approval = await authorizeAccountChange(access, {
            action: addSuppressionToolName,
            description:
              "Block the team from sending outbound mail to one exact address.",
            effect: "write",
            payload: args,
          });
          if (approval !== null) {
            return approval;
          }
          const { suppressOrganizationMailRecipient } =
            await import("../organization-mail-delivery");
          const result = await suppressOrganizationMailRecipient({
            actorUserId: access.userId,
            ...args,
          });
          return {
            content: [
              {
                text: result.changed
                  ? "Recipient suppressed."
                  : "Recipient was already suppressed.",
                type: "text",
              },
            ],
            structuredContent: result,
          };
        }
      )
  );

  const mcpRemoveSuppressionSchema = suppressionRecipientSchema.extend({
    authorization: mcpAuthorizationSchema.optional(),
  });
  const appConfirmation = access.confirmChange !== undefined;
  registrar.registerTool(
    removeSuppressionToolName,
    {
      annotations: {
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
        readOnlyHint: false,
      },
      description: appConfirmation
        ? "Remove a suppression for one exact address so the team can send it mail again. The app handles review and confirmation."
        : "Remove a suppression for one exact address so the team can send it mail again. Use explicit authorization only when the user clearly requested this exact removal. Otherwise request approval first.",
      inputSchema: appConfirmation
        ? suppressionRecipientSchema
        : mcpRemoveSuppressionSchema,
      title: "Remove a recipient suppression",
    },
    async ({
      authorization,
      ...target
    }: z.output<typeof mcpRemoveSuppressionSchema>) =>
      await runTransactionalTool(
        access,
        "transactional-mail-mcp-remove-suppression",
        "Could not remove the recipient suppression.",
        async () => {
          await assertTransactionalTeamAccess({
            organizationId: target.organizationId,
            requireApiKeys: false,
            userId: access.userId,
          });
          const approval = await authorizeAccountChange(
            access,
            {
              action: removeSuppressionToolName,
              description:
                "Remove a suppression for one exact address so the team can send it mail again.",
              effect: "delete",
              payload: target,
            },
            authorization
          );
          if (approval !== null) {
            return approval;
          }
          const { unsuppressOrganizationMailRecipient } =
            await import("../organization-mail-delivery");
          const result = await unsuppressOrganizationMailRecipient({
            actorUserId: access.userId,
            ...target,
          });
          return {
            content: [
              {
                text: result.changed
                  ? "Recipient suppression removed."
                  : "Recipient had no active suppression.",
                type: "text",
              },
            ],
            structuredContent: result,
          };
        }
      )
  );
};
