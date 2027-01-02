import {
  messageDeliverySchema,
  recipientSuppressionListSchema,
  recipientSuppressionQuerySchema,
  sendMessageResultSchema,
  sendOperationSchema,
} from "@quieter/mail/delivery";
import {
  AGENT_INBOXES_API_PATH,
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
  MESSAGES_API_PATH,
  publicMailApiErrorSchema,
  SEND_API_PATH,
  sendIdempotencyKeySchema,
  SEND_STATUS_API_PATH,
  SUPPRESSIONS_API_PATH,
} from "@quieter/mail/public-api";
import { sendMessageInputSchema } from "@quieter/mail/send";
import { createAccountOpenApiComponents } from "@quieter/orpc/control/openapi";
import { controlReadOperationIdSchema } from "@quieter/orpc/control/registry";
import { z } from "zod";

import { agentInboxOperations } from "../public-http/agent-inbox-operations";

const versionSchema = { const: API_COMPATIBILITY_DATE, type: "string" };
const compatibility = { $ref: "#/components/parameters/QuieterVersion" };
const security = [{ organizationApiKey: [] }];
const idempotencyKey = {
  description:
    "Use a unique key for each intended message. Reuse it with the same payload on retry. Completed replay protection lasts seven days.",
  in: "header",
  name: "Idempotency-Key",
  schema: z.toJSONSchema(sendIdempotencyKeySchema, { io: "input" }),
};

const jsonContent = (schema: string) => ({
  "application/json": {
    schema: { $ref: `#/components/schemas/${schema}` },
  },
});

const versionHeader = {
  [API_VERSION_HEADER]: { schema: versionSchema },
};
const jsonResponse = (description: string, schema = "ErrorResponse") => ({
  content: jsonContent(schema),
  description,
  headers: versionHeader,
});

const commonErrors = {
  "400": jsonResponse(
    "Missing or unsupported compatibility date, or invalid request input."
  ),
  "401": jsonResponse("Missing, invalid, disabled, or expired team API key."),
  "403": jsonResponse(
    "The authenticated team does not have transactional API access."
  ),
  "429": {
    ...jsonResponse(
      "The team key or source address exceeded its request quota."
    ),
    headers: {
      ...versionHeader,
      "RateLimit-Limit": { schema: { type: "integer" } },
      "RateLimit-Remaining": { schema: { type: "integer" } },
      "RateLimit-Reset": { schema: { type: "integer" } },
      "Retry-After": {
        description: "Seconds until another request may be admitted.",
        schema: { minimum: 1, type: "integer" },
      },
    },
  },
  "500": jsonResponse("The service could not complete the request."),
};

const accountApi = createAccountOpenApiComponents({
  operations: controlReadOperationIdSchema.options,
});

const agentInboxPaths = Object.fromEntries(
  agentInboxOperations.map(
    ({ action, description, inputSchema, name, outputSchema }) => [
      `${AGENT_INBOXES_API_PATH}/${action}`,
      {
        post: {
          description,
          operationId: name,
          parameters: [compatibility],
          requestBody: {
            content: {
              "application/json": {
                schema: z.toJSONSchema(inputSchema, { io: "input" }),
              },
            },
            required: true,
          },
          responses: {
            "200": {
              content: {
                "application/json": { schema: z.toJSONSchema(outputSchema) },
              },
              description: "Authorized agent inbox result.",
              headers: versionHeader,
            },
            default: jsonResponse(
              "Agent inbox request failed.",
              "AgentInboxError"
            ),
          },
          security: [{ agentKey: [] }],
          tags: ["Agent inboxes"],
        },
      },
    ]
  )
);

export const transactionalApiDocument = {
  components: {
    parameters: {
      QuieterVersion: {
        description: `Send ${API_COMPATIBILITY_DATE}. Responses repeat the supported date in this header.`,
        in: "header",
        name: API_VERSION_HEADER,
        required: true,
        schema: versionSchema,
      },
    },
    schemas: {
      ErrorResponse: z.toJSONSchema(publicMailApiErrorSchema),
      MessageDeliveryResponse: z.toJSONSchema(messageDeliverySchema),
      SendMessageRequest: z.toJSONSchema(sendMessageInputSchema, {
        io: "input",
      }),
      SendMessageResponse: z.toJSONSchema(sendMessageResultSchema),
      SendOperationResponse: z.toJSONSchema(sendOperationSchema),
      SuppressionListResponse: z.toJSONSchema(recipientSuppressionListSchema),
    },
    securitySchemes: {
      organizationApiKey: {
        bearerFormat: "quieter team API key",
        scheme: "bearer",
        type: "http",
      },
    },
  },
  info: {
    description: `Send ${API_VERSION_HEADER} set to ${API_COMPATIBILITY_DATE}. Transactional mail from verified team domains uses bearer team API keys. Each key allows 120 requests per minute across sends and reads, including rejected payloads. Sends also have a 60-request per minute source-address quota.`,
    title: "Quieter API",
    version: API_COMPATIBILITY_DATE,
  },
  openapi: "3.1.0",
  paths: {
    [`${MESSAGES_API_PATH}/{messageId}`]: {
      get: {
        description:
          "Returns a transactional receipt as soon as the send is accepted. A recipient can be queued while delivery feedback is pending. Open tracking is null until a load is recorded. Correlation metadata is returned when provided on send.",
        operationId: "getMessageDelivery",
        parameters: [
          compatibility,
          {
            in: "path",
            name: "messageId",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          ...commonErrors,
          "200": jsonResponse(
            "Current recipient states and delivery events.",
            "MessageDeliveryResponse"
          ),
          "404": jsonResponse(
            "No transactional message with that ID exists for this team."
          ),
        },
        security,
        summary: "Get message delivery status",
      },
    },
    [SEND_API_PATH]: {
      post: {
        description:
          "Send from a verified team domain. Provide your own idempotency key before the first attempt so you can recover after a timeout. The header and body key must match if both are supplied. Without either, the server assigns a new key and returns it on success. Use a single From address, optionally with a display name. The JSON body may be up to 25 MiB. Inline attachments require HTML. Supply either otpToken or one OTP-Token custom header. Structural email headers are prohibited. Open tracking follows the team's policy and applies to HTML only. Metadata is limited to 16 entries, with keys up to 64 and strings up to 512 characters.",
        operationId: "sendMessage",
        parameters: [compatibility, idempotencyKey],
        requestBody: {
          content: jsonContent("SendMessageRequest"),
          required: true,
        },
        responses: {
          ...commonErrors,
          "200": jsonResponse(
            "Replay of a previously accepted receipt.",
            "SendMessageResponse"
          ),
          "201": jsonResponse(
            "Newly accepted for delivery.",
            "SendMessageResponse"
          ),
          "403": jsonResponse(
            "Transactional access or sender verification failed, the plan is paused (plan_paused), or available credits are exhausted (insufficient_credit)."
          ),
          "409": jsonResponse(
            "The key was used with a different payload, the send outcome is uncertain, or pending usage is temporarily holding credits (billing_contention). Use the same key to look up its status."
          ),
          "413": jsonResponse("The JSON payload exceeds 25 MiB."),
          "422": jsonResponse(
            "An attempted recipient is suppressed. The recipient field identifies the blocked address."
          ),
          "502": jsonResponse(
            "The delivery provider rejected the submission. You may retry with the same key and payload."
          ),
        },
        security,
        summary: "Send a mail message",
      },
    },
    [SEND_STATUS_API_PATH]: {
      get: {
        description:
          "Use the original idempotency key to recover the outcome of an interrupted send. A pending or unknown send may still be accepted. A rejected send may be retried with the same key and payload. Completed, prepared, and rejected receipts expire after seven days from their last update. A 404 after that window cannot establish whether a message was sent.",
        operationId: "getSendStatus",
        parameters: [compatibility, { ...idempotencyKey, required: true }],
        responses: {
          ...commonErrors,
          "200": jsonResponse(
            "Current transactional send operation.",
            "SendOperationResponse"
          ),
          "404": jsonResponse(
            "No retained send operation exists for that key and team."
          ),
        },
        security,
        summary: "Look up a send by idempotency key",
      },
    },
    [SUPPRESSIONS_API_PATH]: {
      get: {
        description:
          "List active team suppressions, most recent first. Use an exact recipient address to find an older record. Pass nextCursor as cursor to read the next page.",
        operationId: "listRecipientSuppressions",
        parameters: [
          compatibility,
          ...Object.entries(recipientSuppressionQuerySchema.shape).map(
            ([name, schema]) => ({
              in: "query",
              name,
              schema: z.toJSONSchema(schema, { io: "input" }),
            })
          ),
        ],
        responses: {
          ...commonErrors,
          "200": jsonResponse(
            "A page of active team recipient suppressions.",
            "SuppressionListResponse"
          ),
        },
        security,
        summary: "List recipient suppressions",
      },
    },
  },
  servers: [{ url: "/" }],
};

export const openApiDocument = {
  ...transactionalApiDocument,
  components: {
    ...transactionalApiDocument.components,
    schemas: {
      ...accountApi.components.schemas,
      AgentInboxError: z.toJSONSchema(
        z.object({ code: z.string(), error: z.string() })
      ),
      ...transactionalApiDocument.components.schemas,
    },
    securitySchemes: {
      ...accountApi.components.securitySchemes,
      agentKey: {
        bearerFormat: "Quieter agent key",
        description:
          "An agent key grants access to its own inboxes. HTTP and MCP share a limit of 120 requests per minute per key.",
        scheme: "bearer",
        type: "http",
      },
      ...transactionalApiDocument.components.securitySchemes,
    },
  },
  info: {
    ...transactionalApiDocument.info,
    description: `Send ${API_VERSION_HEADER} set to ${API_COMPATIBILITY_DATE}. Transactional mail from verified team domains uses bearer team API keys. Account reads use a signed-in Quieter session and current resource access. The 120-request per minute key quota is shared by sends, reads, and team-key MCP, including rejected payloads. Sends and team-key MCP also share a 60-request per minute source-address quota.`,
  },
  paths: {
    ...accountApi.paths,
    ...agentInboxPaths,
    ...transactionalApiDocument.paths,
  },
};
