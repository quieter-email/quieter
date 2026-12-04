import {
  chatConnectorSelectionPattern,
  connectorProviderSchema,
} from "../connectors/contracts";
import type { ConnectorProvider } from "../connectors/contracts";
import { listConnectors } from "../connectors/service";
import { connectorMentionPattern } from "../mail-agent/contracts";

type ChatConnectorAccount = {
  account: string;
  connectionId: string;
  workspace: string | null;
};

export type ChatConnectorSelection = {
  accountsByProvider: ReadonlyMap<
    ConnectorProvider,
    readonly ChatConnectorAccount[]
  >;
  legacyConnectionIds: ReadonlySet<string>;
};

export const loadChatConnectorSelection = async (
  text: string,
  userId: string
): Promise<ChatConnectorSelection> => {
  const legacyConnectionIds = new Set(
    [...text.matchAll(connectorMentionPattern)].map((match) => match[1])
  );
  const providers = new Set<ConnectorProvider>();
  for (const [, value] of text.matchAll(chatConnectorSelectionPattern)) {
    const provider = connectorProviderSchema.safeParse(value);
    if (provider.success && provider.data !== "microsoft_calendar") {
      providers.add(provider.data);
    }
  }
  const accountsByProvider = new Map<
    ConnectorProvider,
    ChatConnectorAccount[]
  >();
  if (providers.size > 0) {
    const { connectors } = await listConnectors(userId);
    for (const connector of connectors) {
      if (providers.has(connector.provider) && connector.supportsChatTools) {
        accountsByProvider.set(
          connector.provider,
          connector.accounts
            .filter((account) => account.status === "connected")
            .map((account) => ({
              account:
                account.accountEmail ??
                account.displayName ??
                account.providerAccountId,
              connectionId: account.id,
              workspace: account.providerWorkspaceName ?? null,
            }))
        );
      }
    }
  }
  return { accountsByProvider, legacyConnectionIds };
};
