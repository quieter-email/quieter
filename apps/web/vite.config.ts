import { fileURLToPath } from "node:url";

import { cloudflare } from "@cloudflare/vite-plugin";
import {
  assertLocalDevelopmentDatabaseUrl,
  assertLocalDevelopmentDatabaseUrls,
} from "@quieter/database/local-development";
import { isPublicSitePath } from "@quieter/env/public";
import babel from "@rolldown/plugin-babel";
import { sentryTanstackStart } from "@sentry/tanstackstart-react/vite";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact, { reactCompilerPreset } from "@vitejs/plugin-react";
import { bindings } from "cf/config";
import { wgslVitePlugin } from "vgpu/client";
import type { Plugin, Environment } from "vite-plus";
import { defineConfig, lazyPlugins, loadEnv } from "vite-plus";
import { unstable_readConfig } from "wrangler";

const workspaceRoot = fileURLToPath(new URL("../..", import.meta.url));

const localApiWorkers = [
  {
    binding: "MailApi",
    handler: "mail-api-worker.ts",
    name: "quieter-local-mail-api",
  },
  { binding: "Mcp", handler: "mcp-worker.ts", name: "quieter-local-mcp" },
] as const;

const openLocalPublicSite = (): Plugin => ({
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1:3000");
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        isPublicSitePath(url.pathname)
      ) {
        url.hostname =
          request.headers.host === "localhost:3000" ? "localhost" : "127.0.0.1";
        url.port = "3001";
        response.writeHead(307, { Location: url.href }).end();
      } else {
        next();
      }
    });
  },
  name: "open-local-public-site",
});

/**
 * Cloudflare's Worker env defaults include the "browser" resolve condition. Vite merges
 * condition arrays, so user overrides cannot remove it. AWS SDK v3 then resolves
 * `@aws-sdk/core/client` browser stubs (Symbol.for("node-only")) while Node runtimeConfig
 * still calls emitWarningIfUnsupportedVersion, breaking SESv2Client in createSetup.
 * @see https://github.com/cloudflare/workers-sdk/issues/13952
 */
const preferNodeAwsSdkResolution = (): Plugin => {
  const withoutBrowser = (conditions: string[] | undefined) => {
    if (!conditions) {
      return;
    }
    const next = conditions.filter((condition) => condition !== "browser");
    if (!next.includes("node")) {
      next.push("node");
    }
    conditions.splice(0, conditions.length, ...next);
  };

  return {
    configResolved(config) {
      for (const [name, environment] of Object.entries(config.environments)) {
        if (name === "client") {
          continue;
        }
        withoutBrowser(environment.resolve.conditions);
        environment.optimizeDeps.esbuildOptions ??= {};
        environment.optimizeDeps.esbuildOptions.platform = "node";
        withoutBrowser(environment.optimizeDeps.esbuildOptions.conditions);
        const rolldownResolve = (
          environment.optimizeDeps as {
            rolldownOptions?: { resolve?: { conditionNames?: string[] } };
          }
        ).rolldownOptions?.resolve;
        withoutBrowser(rolldownResolve?.conditionNames);
      }
    },
    name: "prefer-node-aws-sdk-resolution",
  };
};

/**
 * Identifies one build across the client bundle and the file the deployment
 * serves, so a stale tab can tell "the release moved on" apart from "this
 * chunk is genuinely broken". Read at module scope so every environment in a
 * build agrees on the value.
 */
const buildId =
  process.env.QUIETER_BUILD_ID ??
  process.env.GITHUB_SHA ??
  Date.now().toString(36);
process.env.QUIETER_BUILD_ID = buildId;

/** Served from `/assets/` because that prefix bypasses the site password gate. */
const emitBuildId = (): Plugin => ({
  applyToEnvironment: (environment: Environment) =>
    environment.name === "client",
  generateBundle() {
    this.emitFile({
      fileName: "assets/build-id.txt",
      source: buildId,
      type: "asset",
    });
  },
  name: "emit-build-id",
});

const validateLocalDevelopment = (): Plugin => ({
  config(_config, { mode }) {
    assertLocalDevelopmentDatabaseUrls(loadEnv(mode, workspaceRoot, ""));
  },
  name: "validate-local-development",
});

export default defineConfig(({ command, mode }) => {
  const configPath = process.env.SST_WRANGLER_PATH;
  const isDev = command === "serve";
  const isSentryEnabled = !isDev && !!process.env.SENTRY_AUTH_TOKEN;
  const sentryPluginsFor = (
    environmentName: "client" | "ssr",
    outputDirectory: "client" | "server"
  ) =>
    sentryTanstackStart({
      authToken: process.env.SENTRY_AUTH_TOKEN,
      autoInstrumentMiddleware: false,
      // Worker instrumentation is configured by the Cloudflare runtime wrapper.
      buildTimeInstrumentation: false,
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      release: { name: buildId },
      sourcemaps: {
        assets:
          outputDirectory === "client"
            ? ["./.cloudflare/output/v1/workers/default/assets/**/*.js"]
            : ["./.cloudflare/output/v1/workers/default/bundle/**/*.js"],
        // SST still needs server maps when packaging the Worker.
        filesToDeleteAfterUpload:
          outputDirectory === "client"
            ? ["./.cloudflare/output/v1/workers/default/assets/**/*.map"]
            : [],
      },
      telemetry: false,
    }).map((plugin) => ({
      ...plugin,
      applyToEnvironment: (environment: Environment) =>
        environment.name === environmentName,
    }));
  const sentryPlugins = isSentryEnabled
    ? [
        ...sentryPluginsFor("client", "client"),
        ...sentryPluginsFor("ssr", "server"),
      ]
    : [];

  return {
    build: {
      assetsDir: `_releases/${buildId}/assets`,
      chunkSizeWarningLimit: 1200,
      rolldownOptions: {
        // Supplied by the Workers runtime itself, so no bundler can resolve it.
        external: ["cloudflare:workers"],
      },
      sourcemap: isSentryEnabled,
    },
    define: {
      __QUIETER_BUILD_ID__: JSON.stringify(buildId),
      __QUIETER_LOCAL_DEVELOPMENT__: JSON.stringify(isDev),
    },
    envDir: workspaceRoot,
    optimizeDeps: {
      include: [
        "@tiptap/core",
        "@tiptap/react",
        "@tiptap/starter-kit",
        "motion",
        "motion/react",
      ],
    },
    plugins: lazyPlugins(() => [
      wgslVitePlugin(),
      cloudflare({
        auxiliaryWorkers: isDev
          ? localApiWorkers.map(({ handler, name }) => ({
              config: ({ entryWorkerConfig }) => ({
                compatibilityDate: entryWorkerConfig.compatibilityDate,
                compatibilityFlags: entryWorkerConfig.compatibilityFlags,
                entrypoint: `${workspaceRoot}/packages/cloudflare/src/${handler}`,
                env: Object.fromEntries(
                  Object.entries(entryWorkerConfig.env ?? {}).filter(
                    ([binding]) =>
                      !localApiWorkers.some(
                        (worker) => worker.binding === binding
                      )
                  )
                ),
                name,
              }),
              devOnly: true,
            }))
          : [],
        // SST checks this file for its generated config; cf loads the adapter separately.
        config: (loadedConfig) => {
          const { worker } = loadedConfig;
          if (isDev) {
            worker.env = {
              ...worker.env,
              ...Object.fromEntries(
                localApiWorkers.map(({ binding, name }) => [
                  binding,
                  bindings.worker({ worker: name }),
                ])
              ),
            };
            const localValues = loadEnv(mode, workspaceRoot, "");
            for (const [name, binding] of Object.entries(worker.env ?? {})) {
              if (binding.type !== "hyperdrive") {
                continue;
              }
              const value =
                localValues[
                  `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${name}`
                ] || binding.dev?.connectionString;
              if (value) {
                assertLocalDevelopmentDatabaseUrl(
                  "DATABASE_URL",
                  value,
                  localValues
                );
              }
            }
          }
          if (configPath) {
            const config = unstable_readConfig({ config: configPath });
            const bindingNames = [
              ...Object.keys(config.vars),
              ...config.hyperdrive.map((binding) => binding.binding),
              ...config.durable_objects.bindings.map((binding) => binding.name),
              ...config.r2_buckets.map((binding) => binding.binding),
              ...config.services.map((binding) => binding.binding),
            ];
            if (
              worker.name !== config.name ||
              bindingNames.some((name) => !(name in (worker.env ?? {})))
            ) {
              throw new Error(
                "The Cloudflare configuration did not load SST's generated bindings."
              );
            }
          }
          return loadedConfig;
        },
        persistState: { path: `${workspaceRoot}/.wrangler/state` },
        remoteBindings: false,
        viteEnvironment: { name: "ssr" },
      }),
      ...(isDev ? [validateLocalDevelopment(), openLocalPublicSite()] : []),
      preferNodeAwsSdkResolution(),
      tanstackStart({
        router: { routeFileIgnorePattern: "\\.(test|spec)\\.[jt]sx?$" },
      }),
      viteReact(),
      babel({
        presets: [reactCompilerPreset()],
      }),
      tailwindcss(),
      emitBuildId(),
      ...sentryPlugins,
    ]),
    resolve: {
      alias: {
        "#": fileURLToPath(new URL("./src", import.meta.url)),
      },
      dedupe: [
        "@tanstack/react-router",
        "@tiptap/core",
        "@tiptap/pm",
        "@tiptap/react",
        "motion",
        "prosemirror-model",
        "prosemirror-state",
        "prosemirror-transform",
        "prosemirror-view",
        "react",
        "react-dom",
      ],
    },
  };
});
