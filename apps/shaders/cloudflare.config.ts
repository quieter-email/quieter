import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    assets: { notFoundHandling: "none" },
    compatibilityDate: COMPATIBILITY_DATE,
    domains: ["shaders.quieter.email"],
    name: "quieter-shaders",
    previewUrls: false,
    workersDev: false,
  },
});
