import { ORPCError } from "@orpc/server";
import { PolarClientError } from "@polar-sh/sdk";
import type { Polar } from "@polar-sh/sdk/2026-04";
import { serverEnv } from "@quieter/env/server";

import { getPolarServer } from "./polar-config.ts";

export {
  getPolarApiOrganizationId,
  getPolarServer,
  resolvePolarServer,
} from "./polar-config.ts";

let polarClient: {
  accessToken: string;
  environment: ReturnType<typeof getPolarServer>;
  client: Polar;
} | null = null;

const getPolarAccessToken = () => {
  const accessToken = serverEnv.POLAR_ACCESS_TOKEN;

  if (accessToken === undefined || accessToken === "") {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Polar billing is not configured.",
    });
  }

  return accessToken;
};

export const getPolarSandboxMode = () => getPolarServer() === "sandbox";

/**
 * The card was declined, or this customer cannot be charged at all. Our own
 * token or account problems (401, 403) are not the customer's fault.
 */
export const isPolarChargeRefused = (error: unknown) =>
  error instanceof PolarClientError &&
  [400, 402, 404, 422].includes(error.statusCode);

/**
 * The Polar SDK is a thousand generated modules. Loading it on demand keeps it out of
 * the startup path of every handler that imports this package, most of which only
 * report usage or read a plan.
 */
export const getPolarClient = async () => {
  const environment = getPolarServer();
  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV === "local" &&
    environment !== "sandbox"
  ) {
    throw new Error("Local billing requires the Polar sandbox.");
  }
  const accessToken = getPolarAccessToken();
  if (
    polarClient?.environment === environment &&
    polarClient.accessToken === accessToken
  ) {
    return polarClient.client;
  }

  const { createPolar } = await import("@polar-sh/sdk/2026-04");
  const client = createPolar({ accessToken, environment });
  polarClient = { accessToken, client, environment };
  return client;
};

export const ingestPolarEvents = async (
  events: {
    externalCustomerId: string;
    externalId?: string;
    metadata?: Record<string, boolean | number | string>;
    name: string;
    organizationId?: string;
    timestamp?: Date;
  }[],
  options: { notAfter?: Date } = {}
) => {
  const polar = await getPolarClient();
  if (
    options.notAfter !== undefined &&
    options.notAfter.getTime() <= Date.now()
  ) {
    return false;
  }
  await polar.events.ingest(
    {
      events: events.map((event) => ({
        external_customer_id: event.externalCustomerId,
        external_id: event.externalId,
        metadata: event.metadata,
        name: event.name,
        organization_id: event.organizationId,
        timestamp: event.timestamp?.toISOString(),
      })),
    },
    { timeout: 10 }
  );
  return true;
};
