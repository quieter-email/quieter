import { ACCOUNT_API_PATH } from "@quieter/mail/public-api";
import { z } from "zod";

import {
  controlContracts,
  controlDiscoveryInputSchema,
  controlDiscoveryOutputSchema,
  controlErrorSchema,
} from "./contracts";
import { controlOperations } from "./registry";
import type { ControlReadOperationId } from "./registry";

export const createAccountOpenApiComponents = (input: {
  operations: readonly ControlReadOperationId[];
}) => {
  const errorResponse = {
    content: {
      "application/json": { schema: z.toJSONSchema(controlErrorSchema) },
    },
    description: "Account API error without private request details.",
  };
  const paths = Object.fromEntries(
    controlOperations
      .filter((operation) => input.operations.some((id) => id === operation.id))
      .map((operation) => {
        const contract = controlContracts[operation.id];
        return [
          `${ACCOUNT_API_PATH}/${operation.id}`,
          {
            post: {
              operationId: operation.id,
              parameters: [{ $ref: "#/components/parameters/QuieterVersion" }],
              requestBody: {
                content: {
                  "application/json": {
                    schema: z.toJSONSchema(contract.input, { io: "input" }),
                  },
                },
                required: true,
              },
              responses: {
                "200": {
                  content: {
                    "application/json": {
                      schema: z.toJSONSchema(contract.output),
                    },
                  },
                  description: "Current authorized application result.",
                },
                "400": errorResponse,
                "401": errorResponse,
                "403": errorResponse,
                "404": errorResponse,
                "409": errorResponse,
                "429": errorResponse,
                "500": errorResponse,
              },
              security: [{ applicationSession: [] }],
              "x-quieter-effect": operation.effect,
              "x-quieter-scope": operation.scope,
              "x-quieter-target": operation.target,
            },
          },
        ] as const;
      })
  );
  return {
    components: {
      schemas: {
        ControlDiscoveryInput: z.toJSONSchema(controlDiscoveryInputSchema),
        ControlDiscoveryOutput: z.toJSONSchema(controlDiscoveryOutputSchema),
        ControlError: z.toJSONSchema(controlErrorSchema),
      },
      securitySchemes: {
        applicationSession: {
          description:
            "Existing signed-in application session cookies. Bearer credentials and transactional API keys are not accepted.",
          in: "header",
          name: "Cookie",
          type: "apiKey",
        },
      },
    },
    paths: Object.assign(paths, {
      [`${ACCOUNT_API_PATH}/capabilities`]: {
        post: {
          operationId: "discoverControlOperations",
          parameters: [{ $ref: "#/components/parameters/QuieterVersion" }],
          requestBody: {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ControlDiscoveryInput" },
              },
            },
            required: true,
          },
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    $ref: "#/components/schemas/ControlDiscoveryOutput",
                  },
                },
              },
              description:
                "Operations available for the current session and target.",
            },
            "400": errorResponse,
            "401": errorResponse,
            "403": errorResponse,
            "429": errorResponse,
            "500": errorResponse,
          },
          security: [{ applicationSession: [] }],
        },
      },
    }),
  };
};
