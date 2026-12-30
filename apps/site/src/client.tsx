import {
  initBrowserReporting,
  reactErrorHandlers,
} from "@quieter/app/lib/browser-error-reporting";
import { PUBLIC_SITE_ASSET_PREFIX } from "@quieter/env/public";
import { StartClient } from "@tanstack/react-start/client";
import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

initBrowserReporting({
  assets: PUBLIC_SITE_ASSET_PREFIX,
  runtime: "site",
});

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <StartClient />
    </StrictMode>,
    reactErrorHandlers
  );
});
