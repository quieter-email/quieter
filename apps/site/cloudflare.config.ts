import { defineConfig } from "cf/config";

import { COMPATIBILITY_DATE } from "../../packages/cloudflare/src/compatibility-date.ts";

export default defineConfig({
  worker: {
    compatibilityDate: COMPATIBILITY_DATE,
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/server.ts",
    name: "quieter-public-site",
  },
});
