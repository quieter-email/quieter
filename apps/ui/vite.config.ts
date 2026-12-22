import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { wgslVitePlugin } from "vgpu/client";
import { defineConfig } from "vite-plus";

export default defineConfig({
  envPrefix: [],
  plugins: [wgslVitePlugin(), react(), tailwindcss()],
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
