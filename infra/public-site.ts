import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";

import {
  PRODUCTION_PUBLIC_SITE_WORKER,
  readPublicSiteBuild,
} from "./public-site-build";
import { cloudflareWorkerObservability } from "./runtime";
import { production } from "./stage";

export const createPublicSite = () => {
  const { assets, digest, handler } = readPublicSiteBuild();
  return new sst.cloudflare.Worker("PublicSite", {
    assets: { directory: assets },
    compatibility: {
      date: COMPATIBILITY_DATE,
      flags: ["nodejs_compat"],
    },
    dev: false,
    // The SST asset directory input stays constant when only a file changes.
    environment: { QUIETER_PUBLIC_SITE_DIGEST: digest },
    handler,
    transform: {
      worker(args) {
        args.observability = cloudflareWorkerObservability;
        if (production) {
          args.scriptName = PRODUCTION_PUBLIC_SITE_WORKER;
        }
      },
    },
    url: false,
  });
};
