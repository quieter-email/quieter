import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

export default defineConfig({
  envPrefix: ["VITE_SENTRY_DSN"],
  plugins: [cloudflare({ remoteBindings: false }), react(), tailwindcss()],
  resolve: { dedupe: ["motion", "react", "react-dom"] },
});
