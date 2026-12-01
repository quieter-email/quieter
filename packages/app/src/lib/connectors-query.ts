import { rpc } from "@quieter/app/lib/orpc";
import { appRuntime, openExternalUrl } from "@quieter/app/runtime";
import type { ConnectionResult } from "@quieter/orpc/desktop-setup-contracts";
import { queryOptions } from "@tanstack/react-query";

export type ConnectorProvider = Parameters<
  typeof rpc.connectors.startConnection
>[0]["provider"];

export const CONNECTORS_QUERY_KEY = ["connectors"] as const;

export const connectorsQueryOptions = () =>
  queryOptions({
    queryFn: async ({ signal }) =>
      await rpc.connectors.list(undefined, { signal }),
    queryKey: CONNECTORS_QUERY_KEY,
    staleTime: 60_000,
  });

export const connectionResultMessage: Record<ConnectionResult, string> = {
  canceled: "Account setup was canceled.",
  connected: "Account connected.",
  error: "Account setup could not be completed. Try connecting again.",
  expired: "This account setup expired. Start a new connection to try again.",
  missing_permission:
    "Access was incomplete. Reconnect and grant the requested permissions.",
  refreshed:
    "This account was already connected. Its access was updated. Check any destinations that use it.",
  wrong_account: "Choose the same account when reconnecting.",
};

export const openConnectorLink = async (input: {
  connectionId?: string;
  provider: ConnectorProvider;
  returnTo: string;
}) => {
  if (appRuntime.openDesktopSetup) {
    const { returnTo, ...operation } = input;
    const setup = await rpc.connectors.createDesktopSetup({
      ...operation,
      kind: "connector",
    });
    await appRuntime.openDesktopSetup({ ...setup, returnTo });
    return;
  }
  const { authorizationUrl } = await rpc.connectors.startConnection(input);
  await openExternalUrl(authorizationUrl);
};
