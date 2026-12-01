import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    assets: { notFoundHandling: "none" },
    compatibilityDate: COMPATIBILITY_DATE,
    domains: ["ui.quieter.email"],
    name: "quieter-ui-catalog",
    previewUrls: false,
    workersDev: false,
  },
});
