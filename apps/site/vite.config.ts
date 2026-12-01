import { fileURLToPath } from "node:url";

import { cloudflare } from "@cloudflare/vite-plugin";
import { PUBLIC_SITE_ASSET_PREFIX } from "@quieter/env/public";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { wgslVitePlugin } from "vgpu/client";
import { defineConfig } from "vite-plus";

const localAppOrigin = "http://127.0.0.1:3000";

export default defineConfig({
  build: {
    assetsDir: PUBLIC_SITE_ASSET_PREFIX.slice(1, -1),
    chunkSizeWarningLimit: 1200,
  },
  envDir: fileURLToPath(new URL("../..", import.meta.url)),
  plugins: [
    {
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const url = new URL(request.url ?? "/", localAppOrigin);
          if (url.pathname === "/auth" || url.pathname === "/site-password") {
            url.hostname =
              request.headers.host === "localhost:3001"
                ? "localhost"
                : "127.0.0.1";
            response.writeHead(307, { Location: url.href }).end();
          } else {
            next();
          }
        });
      },
      name: "open-local-app",
    },
    wgslVitePlugin(),
    cloudflare({ remoteBindings: false, viteEnvironment: { name: "ssr" } }),
    tanstackStart(),
    viteReact(),
    tailwindcss(),
  ],
  resolve: {
    alias: { "#": fileURLToPath(new URL("./src", import.meta.url)) },
    dedupe: ["@tanstack/react-router", "motion", "react", "react-dom"],
  },
  server: {
    proxy: {
      "/api/waitlist": localAppOrigin,
      "/openapi.json": localAppOrigin,
      "^/(apple-touch-icon|favicon|icon|safari-pinned-tab|site\\.webmanifest)":
        localAppOrigin,
    },
  },
});
