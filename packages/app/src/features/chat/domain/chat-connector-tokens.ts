import { getConnectorIcon } from "@quieter/app/lib/connector-icons";
import {
  CONNECTOR_PROVIDERS,
  connectorDisplayNames,
} from "@quieter/orpc/connectors/contracts";
import { cn } from "@quieter/ui/cn";
import type { TokenFieldToken } from "@quieter/ui/token-field";

export const chatConnectorTokens: TokenFieldToken[] = CONNECTOR_PROVIDERS.map(
  (provider) => {
    const icon = getConnectorIcon(provider);
    return {
      iconClassName: cn("size-4", icon.className),
      iconSrc: icon.src,
      id: provider,
      label: connectorDisplayNames[provider],
      match: "literal",
      text: `[[connector:${provider}]]`,
    };
  }
);
