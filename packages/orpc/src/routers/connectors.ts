import { z } from "zod";

import { connectorOAuthRetryTicketSchema } from "../connectors/contracts";
import { desktopSetupOperation } from "../connectors/desktop-setup-contracts";
import {
  connectorProviderSchema,
  disconnectConnector,
  listConnectorActionDependencies,
  listConnectors,
  readConnectorAccountAccess,
  retryConnectorOAuth,
  startConnectorOAuth,
} from "../connectors/service";
import { getRequestHeaders } from "../context";
import { protectedProcedure, setupProcedure } from "./base";

export const connectorsRouter = {
  accountAccess: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        connectionId: z.string().trim().min(1),
        provider: connectorProviderSchema,
      })
    )
    .handler(
      async ({ context, input, signal }) =>
        await readConnectorAccountAccess({
          ...input,
          signal,
          userId: context.userId,
        })
    ),
  actionDependencies: protectedProcedure
    .route({ method: "GET" })
    .input(
      z.object({
        connectionId: z.string().trim().min(1),
        provider: connectorProviderSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await listConnectorActionDependencies({
          ...input,
          userId: context.userId,
        })
    ),
  createDesktopSetup: setupProcedure
    .input(desktopSetupOperation)
    .handler(async ({ context, errors, input }) => {
      if (input.kind !== "gmail" && !context.onboardingComplete) {
        throw errors.FORBIDDEN({
          message: "Finish setting up your account first.",
        });
      }
      const { createDesktopSetup } =
        await import("../connectors/desktop-setup");
      return await createDesktopSetup({
        headers: getRequestHeaders(context),
        operation: input,
        userId: context.userId,
      });
    }),
  desktopSetupResult: setupProcedure
    .route({ method: "GET" })
    .input(z.object({ id: z.string().regex(/^[a-f0-9]{64}$/u) }))
    .handler(async ({ context, input }) => {
      const { getDesktopSetupResult } =
        await import("../connectors/desktop-setup");
      return await getDesktopSetupResult(getRequestHeaders(context), input.id);
    }),
  disconnect: protectedProcedure
    .input(
      z.object({
        connectionId: z.string().trim().min(1).optional(),
        provider: connectorProviderSchema,
      })
    )
    .handler(
      async ({ context, input }) =>
        await disconnectConnector({ ...input, userId: context.userId })
    ),

  list: protectedProcedure
    .route({ method: "GET" })
    .handler(async ({ context }) => await listConnectors(context.userId)),

  retryConnection: protectedProcedure
    .input(z.object({ ticket: connectorOAuthRetryTicketSchema }))
    .handler(
      async ({ context, input }) =>
        await retryConnectorOAuth({
          headers: getRequestHeaders(context),
          ticket: input.ticket,
          userId: context.userId,
        })
    ),

  startConnection: protectedProcedure
    .input(
      z.object({
        connectionId: z.string().trim().min(1).optional(),
        provider: connectorProviderSchema,
        returnTo: z.string().optional(),
      })
    )
    .handler(
      async ({ context, input }) =>
        await startConnectorOAuth({
          ...input,
          headers: getRequestHeaders(context),
          userId: context.userId,
        })
    ),
};
