import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { wgslVitePlugin } from "vgpu/client";
import { defineConfig } from "vite-plus";

import { referenceHeaders } from "../../scripts/reference-headers";

export default defineConfig({
  envPrefix: ["VITE_SENTRY_DSN"],
  plugins: [referenceHeaders(), wgslVitePlugin(), react(), tailwindcss()],
  resolve: {
    dedupe: [
      "@tanstack/react-query",
      "@tanstack/react-router",
      "motion",
      "react",
      "react-dom",
    ],
  },
});
