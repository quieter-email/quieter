import { createWebClientEnv } from "@quieter/env/client";
import type { Plugin } from "vite-plus";

export const referenceHeaders = (): Plugin => {
  let connection = "'none'";
  return {
    apply: "build",
    configResolved({ env }) {
      const { VITE_SENTRY_DSN } = createWebClientEnv(env);
      if (!VITE_SENTRY_DSN) {
        return;
      }
      const { origin, pathname, protocol } = new URL(VITE_SENTRY_DSN);
      const project = /^(?<prefix>(?:\/[\w.-]+)*)\/(?<id>\d+)\/?$/u.exec(
        pathname
      )?.groups;
      if (protocol !== "https:" || !project) {
        throw new Error(
          "The reference site requires an HTTPS Sentry project DSN."
        );
      }
      connection = `${origin}${project.prefix}/api/${project.id}/envelope/`;
    },
    generateBundle() {
      this.emitFile({
        fileName: "_headers",
        source: `/*
  Content-Security-Policy: default-src 'self'; connect-src ${connection}; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
`,
        type: "asset",
      });
    },
    name: "quieter-reference-headers",
  };
};
