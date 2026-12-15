import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";
import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/", "/index.html"],
    },
    compatibilityDate: COMPATIBILITY_DATE,
    compatibilityFlags: ["nodejs_compat"],
    domains: ["docs.quieter.email"],
    entrypoint: "src/server.tsx",
    env: { ASSETS: bindings.assets() },
    name: "quieter-docs",
    previewUrls: false,
    workersDev: false,
  },
});
