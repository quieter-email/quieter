import {
  initBrowserReporting,
  reactErrorHandlers,
} from "@quieter/app/lib/browser-error-reporting";
import { DEPLOYMENT_ASSET_PREFIX } from "@quieter/env/deployment";
import { StartClient } from "@tanstack/react-start/client";
import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";

import { checkForDeploymentUpdate } from "./lib/stale-deployment";

initBrowserReporting({
  assets: `${DEPLOYMENT_ASSET_PREFIX}${__QUIETER_BUILD_ID__}/assets/`,
  checkDeployment: checkForDeploymentUpdate,
  release: __QUIETER_BUILD_ID__,
  runtime: "web",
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
