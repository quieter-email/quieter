import {
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
  MESSAGES_API_PATH,
  SEND_API_PATH,
  SUPPRESSIONS_API_PATH,
} from "@quieter/mail/public-api";

const compatibilityDateParameter = {
  description: `Required compatibility date. Send ${API_COMPATIBILITY_DATE}. A new date is published only when a breaking change replaces this one. Responses repeat the date in this header.`,
  in: "header",
  name: API_VERSION_HEADER,
  required: true,
  schema: {
    const: API_COMPATIBILITY_DATE,
    type: "string",
  },
};

export const openApiDocument = {
  components: {
    parameters: {
      QuieterVersion: compatibilityDateParameter,
    },
    schemas: {
      ErrorResponse: {
        additionalProperties: false,
        properties: {
          code: { type: "string" },
          error: {
            type: "string",
          },
        },
        required: ["error"],
        type: "object",
      },
      MessageDeliveryResponse: {
        additionalProperties: false,
        properties: {
          events: {
            items: {
              additionalProperties: false,
              properties: {
                diagnosticCode: { type: ["string", "null"] },
                eventType: {
                  enum: [
                    "bounced",
                    "complained",
                    "delayed",
                    "delivered",
                    "rejected",
                    "sent",
                  ],
                },
                occurredAt: { format: "date-time", type: "string" },
                providerStatus: { type: ["string", "null"] },
                reason: { type: ["string", "null"] },
                recipient: { format: "email", type: "string" },
              },
              required: ["eventType", "occurredAt", "recipient"],
              type: "object",
            },
            type: "array",
          },
          messageId: { type: "string" },
          recipients: {
            items: {
              additionalProperties: false,
              properties: {
                lastEventAt: { format: "date-time", type: "string" },
                recipient: { format: "email", type: "string" },
                status: {
                  enum: [
                    "bounced",
                    "complained",
                    "delayed",
                    "delivered",
                    "rejected",
                    "sent",
                  ],
                },
              },
              required: ["lastEventAt", "recipient", "status"],
              type: "object",
            },
            type: "array",
          },
        },
        required: ["events", "messageId", "recipients"],
        type: "object",
      },
      SendMessageRequest: {
        additionalProperties: false,
        properties: {
          attachments: {
            items: {
              additionalProperties: false,
              properties: {
                content: {
                  description: "Base64 encoded attachment bytes.",
                  type: "string",
                },
                contentId: { type: "string" },
                contentType: {
                  default: "application/octet-stream",
                  type: "string",
                },
                disposition: {
                  default: "attachment",
                  enum: ["attachment", "inline"],
                  type: "string",
                },
                filename: { minLength: 1, type: "string" },
              },
              required: ["filename", "content"],
              type: "object",
            },
            type: "array",
          },
          bcc: {
            oneOf: [
              { type: "string" },
              { items: { type: "string" }, type: "array" },
            ],
          },
          cc: {
            oneOf: [
              { type: "string" },
              { items: { type: "string" }, type: "array" },
            ],
          },
          from: {
            description:
              "Sender address. Display names are supported; the email domain must be verified for the team that owns the API key.",
            examples: ["Demo <demo@quieter.email>"],
            type: "string",
          },
          headers: {
            description:
              "Custom email headers. For topic-specific unsubscribe, set List-ID to a stable identifier for the topic and List-Unsubscribe to your recipient-specific unsubscribe URL in angle brackets. Your endpoint manages the subscription.",
            examples: [
              {
                "List-ID": "<product-updates.example.com>",
                "List-Unsubscribe":
                  "<https://example.com/unsubscribe/product-updates/signed-token>",
              },
            ],
            oneOf: [
              { additionalProperties: { type: "string" }, type: "object" },
              {
                items: {
                  additionalProperties: false,
                  properties: {
                    name: { type: "string" },
                    value: { type: "string" },
                  },
                  required: ["name", "value"],
                  type: "object",
                },
                type: "array",
              },
            ],
          },
          html: {
            minLength: 1,
            type: "string",
          },
          idempotencyKey: {
            description: "Completed replay protection lasts seven days.",
            type: "string",
          },
          metadata: {
            additionalProperties: {
              type: ["string", "number", "boolean", "null"],
            },
            type: "object",
          },
          replyTo: {
            oneOf: [
              { type: "string" },
              { items: { type: "string" }, type: "array" },
            ],
          },
          subject: {
            minLength: 1,
            type: "string",
          },
          tags: {
            items: {
              additionalProperties: false,
              properties: {
                name: { type: "string" },
                value: { type: "string" },
              },
              required: ["name", "value"],
              type: "object",
            },
            type: "array",
          },
          text: {
            minLength: 1,
            type: "string",
          },
          to: {
            oneOf: [
              { type: "string" },
              { items: { type: "string" }, minItems: 1, type: "array" },
            ],
          },
        },
        required: ["from", "subject", "text", "to"],
        type: "object",
      },
      SendMessageResponse: {
        additionalProperties: false,
        properties: {
          idempotent: {
            description:
              "Present when an idempotency key returned a previous result.",
            type: "boolean",
          },
          messageId: {
            type: ["string", "null"],
          },
          sent: {
            const: true,
            type: "boolean",
          },
        },
        required: ["messageId", "sent"],
        type: "object",
      },
      SuppressionListResponse: {
        additionalProperties: false,
        properties: {
          data: {
            items: {
              additionalProperties: false,
              properties: {
                createdAt: { format: "date-time", type: "string" },
                reason: { enum: ["bounce", "complaint"] },
                recipient: { format: "email", type: "string" },
                sourceProviderMessageId: { type: "string" },
              },
              required: [
                "createdAt",
                "reason",
                "recipient",
                "sourceProviderMessageId",
              ],
              type: "object",
            },
            type: "array",
          },
        },
        required: ["data"],
        type: "object",
      },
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
    description: `REST API for sending mail from verified sender domains and reading delivery state and suppressions. Authenticate every request with a bearer team API key. Send ${API_VERSION_HEADER} set to ${API_COMPATIBILITY_DATE}. Responses repeat that date. A new date is published only when a breaking change replaces this behavior.`,
    title: "quieter API",
    version: API_COMPATIBILITY_DATE,
  },
  openapi: "3.1.0",
  paths: {
    [`${MESSAGES_API_PATH}/{messageId}`]: {
      get: {
        description:
          "Returns recipient-level delivery state and event history for a sent message.",
        operationId: "getMessageDelivery",
        parameters: [
          { $ref: "#/components/parameters/QuieterVersion" },
          {
            in: "path",
            name: "messageId",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/MessageDeliveryResponse",
                },
              },
            },
            description: "Current recipient delivery state and event history.",
          },
          "400": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description: "Missing or unsupported compatibility date.",
          },
          "401": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description:
              "Missing or invalid team API key (invalid_credential).",
          },
          "404": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description: "Message not found for this team.",
          },
        },
        security: [{ organizationApiKey: [] }],
        summary: "Get message delivery status",
      },
    },
    [SEND_API_PATH]: {
      post: {
        description:
          "Sends a message from a verified sender domain owned by the team API key.",
        operationId: "sendMessage",
        parameters: [{ $ref: "#/components/parameters/QuieterVersion" }],
        requestBody: {
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/SendMessageRequest" },
            },
          },
          required: true,
        },
        responses: {
          "200": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SendMessageResponse" },
              },
            },
            description:
              "Idempotent replay returned a previously accepted message result.",
          },
          "201": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SendMessageResponse" },
              },
            },
            description: "Message accepted by the mail provider.",
          },
          "400": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description:
              "Invalid message payload, or a missing or unsupported compatibility date.",
          },
          "401": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description: "Missing or invalid team API key.",
          },
          "403": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description:
              "The sender domain is unverified, the plan is paused (plan_paused), or the spending balance or limit is exhausted (insufficient_credit).",
          },
          "409": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description:
              "The idempotency key was used with a different message, the send outcome is uncertain, or pending usage is temporarily holding credits (billing_contention).",
          },
          "413": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description: "Message payload is too large.",
          },
          "422": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description: "One or more recipients are suppressed.",
          },
          "500": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description: "The message could not be sent.",
          },
        },
        security: [{ organizationApiKey: [] }],
        summary: "Send a mail message",
      },
    },
    [SUPPRESSIONS_API_PATH]: {
      get: {
        description:
          "Lists recipients suppressed after permanent bounces or complaints.",
        operationId: "listRecipientSuppressions",
        parameters: [
          { $ref: "#/components/parameters/QuieterVersion" },
          {
            in: "query",
            name: "limit",
            required: false,
            schema: { maximum: 500, minimum: 1, type: "integer" },
          },
        ],
        responses: {
          "200": {
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/SuppressionListResponse",
                },
              },
            },
            description: "Active team recipient suppressions.",
          },
          "400": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description: "Missing or unsupported compatibility date.",
          },
          "401": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ErrorResponse" },
              },
            },
            description: "Missing or invalid team API key.",
          },
        },
        security: [{ organizationApiKey: [] }],
        summary: "List recipient suppressions",
      },
    },
  },
  servers: [
    {
      url: "https://quieter.email/",
    },
  ],
};
