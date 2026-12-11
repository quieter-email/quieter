import { z } from "zod";

import { connectorProviderSchema } from "./contracts";

export const desktopSetupOperation = z.discriminatedUnion("kind", [
  z.strictObject({
    connectionId: z.string().trim().min(1).max(500).optional(),
    kind: z.literal("connector"),
    provider: connectorProviderSchema,
  }),
  z.strictObject({
    capability: z.literal("calendar").optional(),
    kind: z.literal("gmail"),
    loginHint: z.email().optional(),
    mailboxId: z.string().trim().min(1).max(500).optional(),
    organizationId: z.string().trim().min(1).max(500).optional(),
  }),
]);

export const connectionResult = z.enum([
  "connected",
  "refreshed",
  "canceled",
  "expired",
  "wrong_account",
  "missing_permission",
  "error",
]);

export type ConnectionResult = z.infer<typeof connectionResult>;
