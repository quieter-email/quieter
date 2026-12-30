/* oxlint-disable eslint/max-classes-per-file -- The deployment subclass captures release bindings during SST's build-plan hook. */
import { readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import { COMPATIBILITY_DATE } from "@quieter/cloudflare/compatibility-date";
import { webReleasePlanSchema } from "@quieter/env/deployment";
import { createSstCommandEnv } from "@quieter/env/sst";
import { z } from "zod";

import type { createAppDatabase } from "./database";
import { createPublicApiWorkers } from "./public-api-workers";
import { createPublicSite } from "./public-site";
import {
  cloudflareWorkerBuild,
  cloudflareWorkerObservability,
} from "./runtime";
import {
  appOrigin,
  deploymentEnvironment,
  getEnvironmentValue,
  hosted,
  production,
  sentryEnvironment,
  stage,
  staging,
} from "./stage";
import type { SecretBindings, SecretResource, SstLinkable } from "./types";
import { createNativeWeb } from "./web-native";
import {
  assertSstWebReleasePlan,
  deriveWebReleaseScope,
  deriveStagingWebReleaseScope,
  STAGING_WEB_RELEASE_SLOTS,
  WEB_RELEASE_SLOTS,
} from "./web-release-scope";

const webSitePath = "apps/web";

const releaseSlots = staging ? STAGING_WEB_RELEASE_SLOTS : WEB_RELEASE_SLOTS;

const resolveWebDomain = () => {
  if (production) {
    return { name: "quieter.email", redirects: ["www.quieter.email"] };
  }
  return staging ? new URL(appOrigin).hostname : undefined;
};

/**
 * SST hardcodes the Worker `main` to TanStack's default server entry, which
 * skips `apps/web/src/server.ts` and therefore the `Sentry.withSentry` wrapper.
 */
class WebTanStackStart extends sst.cloudflare.TanStackStart {
  // eslint-disable-next-line class-methods-use-this -- overrides an SST instance hook
  protected override buildPlan(outputPath: $util.Output<string>) {
    return outputPath.apply(async (directory) => {
      const workerDirectory = ".cloudflare/output/v1/workers/default";
      const config = z
        .object({ manifest: z.object({ mainModule: z.string().min(1) }) })
        .parse(
          JSON.parse(
            await readFile(
              path.join(directory, workerDirectory, "worker.config.json"),
              "utf-8"
            )
          )
        );
      const bundleDirectory = path.resolve(
        directory,
        workerDirectory,
        "bundle"
      );
      const serverPath = path.resolve(
        bundleDirectory,
        config.manifest.mainModule
      );
      const relativePath = path.relative(bundleDirectory, serverPath);
      if (
        relativePath === ".." ||
        relativePath.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relativePath)
      ) {
        throw new Error(
          "The Cloudflare Worker entry must be inside its bundle."
        );
      }
      const assets = `${workerDirectory}/assets`;
      const [serverStats, assetStats] = await Promise.all([
        stat(serverPath),
        stat(path.join(directory, assets)),
      ]);
      if (!serverStats.isFile() || !assetStats.isDirectory()) {
        throw new Error("The Cloudflare web build is incomplete.");
      }
      return {
        assets,
        server: path.relative(directory, serverPath).replaceAll("\\", "/"),
      };
    });
  }

  // eslint-disable-next-line class-methods-use-this -- overrides an SST instance hook
  protected override buildWrangler() {
    return {
      main: path.resolve(webSitePath, "src/server.ts"),
    };
  }
}

export const createWeb = (
  appDatabase: ReturnType<typeof createAppDatabase>,
  runtimeEnvironment: Record<string, $util.Input<string>>,
  links: SstLinkable[],
  nativeBindings: {
    mailSendResources: string[];
    secretBindings: SecretBindings;
    signingSecret: SecretResource;
    sentrySecret: SecretResource;
  }
) => {
  const commandEnv = createSstCommandEnv();
  if (staging && commandEnv.QUIETER_NATIVE_WEB === "true") {
    throw new Error("Staging does not support native web releases yet.");
  }
  const nativeMode =
    production && !$dev && commandEnv.QUIETER_NATIVE_WEB === "true";
  const nativeBootstrap =
    nativeMode && commandEnv.QUIETER_NATIVE_WEB_BOOTSTRAP === "true";
  const deployment =
    hosted && !$dev
      ? webReleasePlanSchema.parse(
          JSON.parse(readFileSync(".sst/web-deployment.json", "utf-8"))
        )
      : null;
  if (
    deployment !== null &&
    deployment.manifest.current.buildId !== commandEnv.QUIETER_BUILD_ID
  ) {
    throw new Error("The prepared web routing belongs to another build.");
  }
  if (staging && deployment?.updateSlot === null) {
    throw new Error(
      "Staging must publish a new web build on every deployment."
    );
  }
  if (deployment !== null) {
    assertSstWebReleasePlan({
      cutoverBuildId: commandEnv.QUIETER_ACTION_CUTOVER_BUILD_ID,
      nativeMode,
      plan: deployment,
      staging,
    });
  }
  const region = staging
    ? "eu-west-1"
    : getEnvironmentValue("AWS_REGION", "eu-central-1");
  const environment = {
    AWS_DEFAULT_REGION: region,
    AWS_REGION: region,
    BETTER_AUTH_APP_NAME: getEnvironmentValue(
      "BETTER_AUTH_APP_NAME",
      "quieter"
    ),
    BETTER_AUTH_TRUSTED_ORIGINS: staging
      ? ""
      : getEnvironmentValue("BETTER_AUTH_TRUSTED_ORIGINS", ""),
    BETTER_AUTH_URL: appOrigin,
    NODE_ENV: "production",
    QUIETER_AUTH_MAIL_MODE: getEnvironmentValue(
      "QUIETER_AUTH_MAIL_MODE",
      "api"
    ),
    QUIETER_AUTH_MAIL_SENDER: getEnvironmentValue(
      "QUIETER_AUTH_MAIL_SENDER",
      "auth@quieter.email"
    ),
    QUIETER_DEPLOYMENT_ENV: deploymentEnvironment,
    QUIETER_GMAIL_AI_AUTOMATION_ENABLED: String(production),
    QUIETER_MAIL_API_URL: `${appOrigin}/api/send`,
    QUIETER_PREVIEW_PERSONAS_ENABLED: getEnvironmentValue(
      "QUIETER_PREVIEW_PERSONAS_ENABLED",
      "false"
    ),
    SENTRY_ENVIRONMENT: sentryEnvironment,
    VITE_LOGO_DEV_PUBLISHABLE_KEY: getEnvironmentValue(
      "VITE_LOGO_DEV_PUBLISHABLE_KEY",
      ""
    ),
    VITE_PUBLIC_POSTHOG_HOST: getEnvironmentValue(
      "VITE_PUBLIC_POSTHOG_HOST",
      "https://eu.i.posthog.com"
    ),
    VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: getEnvironmentValue(
      "VITE_PUBLIC_POSTHOG_PROJECT_TOKEN",
      ""
    ),
    VITE_QUIETER_PREVIEW_PERSONAS_ENABLED: getEnvironmentValue(
      "VITE_QUIETER_PREVIEW_PERSONAS_ENABLED",
      "false"
    ),
    VITE_SENTRY_DSN: getEnvironmentValue("VITE_SENTRY_DSN", ""),
    ...runtimeEnvironment,
  };
  const webSecrets = Object.fromEntries(
    Object.entries(nativeBindings.secretBindings).filter(
      ([name]) =>
        name !== "AGENT_WEBHOOK_ENCRYPTION_KEY" &&
        (staging || name !== "QUIETER_GMAIL_LIVE_SECRET")
    )
  );
  const nativeWeb = nativeMode
    ? createNativeWeb({
        accountId: commandEnv.CLOUDFLARE_DEFAULT_ACCOUNT_ID ?? "",
        hyperdriveId: appDatabase.id,
        linkPermissions: links,
        runtimeEnvironment: environment,
        ...nativeBindings,
        secretBindings: webSecrets,
      })
    : null;
  const legacyWebEnvironment = {
    ...environment,
    QUIETER_BUILD_ID: commandEnv.QUIETER_BUILD_ID ?? `local-${stage}`,
  };
  const releaseLinks = [...Object.values(webSecrets), appDatabase, ...links];
  const publicServices = $dev
    ? null
    : {
        publicSite: createPublicSite().nodes.worker.scriptName,
        ...createPublicApiWorkers({
          appDatabase,
          environment,
          mailSendResources: nativeBindings.mailSendResources,
          permissions: links,
          secrets: nativeBindings.secretBindings,
          sentrySecret: nativeBindings.sentrySecret,
        }),
      };
  const reuseWebBuild = deployment !== null && deployment.updateSlot === null;
  let promotionManifest: $util.Input<string> | undefined;
  class RetainedWebTanStackStart extends WebTanStackStart {
    protected override buildPlan(outputPath: $util.Output<string>) {
      // Both release slots are excluded when the live build is reused.
      const plan = reuseWebBuild
        ? $util.output({
            assets: ".cloudflare/output/v1/workers/default/assets",
            server: "../../packages/cloudflare/src/web-router.ts",
          })
        : super.buildPlan(outputPath);
      if (deployment !== null) {
        const scope = staging
          ? deriveStagingWebReleaseScope(deployment)
          : deriveWebReleaseScope(deployment);
        const promotionEtags: $util.Output<string>[] = [];
        for (const { componentName, slot, serviceName } of releaseSlots) {
          const release = new sst.cloudflare.Worker(componentName, {
            assets: {
              directory: $util
                .all([outputPath, plan])
                .apply(([directory, paths]) =>
                  path.join(directory, paths.assets)
                ),
            },
            build: cloudflareWorkerBuild,
            compatibility: {
              date: COMPATIBILITY_DATE,
              flags: ["nodejs_compat", "global_fetch_strictly_public"],
            },
            dev: false,
            environment: legacyWebEnvironment,
            handler: $util
              .all([outputPath, plan])
              .apply(([directory, paths]) =>
                path.join(directory, paths.server)
              ),
            link: releaseLinks,
            transform: {
              worker(args) {
                args.observability = cloudflareWorkerObservability;
                args.scriptName = serviceName;
              },
            },
            url: false,
          });
          if (
            scope.promotionSlots.some((promotion) => promotion.slot === slot)
          ) {
            promotionEtags.push(release.nodes.worker.etag);
          }
        }
        promotionManifest =
          promotionEtags.length === 0
            ? JSON.stringify(deployment.manifest)
            : $util
                .all(promotionEtags)
                .apply(() => JSON.stringify(deployment.manifest));
      }
      return plan;
    }
  }
  $util.runtime.registerStackTransformation(({ name, opts, props, type }) =>
    type === "command:local:Command" && name === "WebBuilder"
      ? {
          opts,
          props: {
            ...props,
            // The command provider inherits runner credentials without tracking them.
            environment: $util
              .output(props.environment)
              .apply((values: Record<string, string>) =>
                Object.fromEntries(
                  Object.entries(values).filter(
                    ([key]) =>
                      Object.hasOwn(environment, key) ||
                      key === "SST" ||
                      key === "SST_WRANGLER_PATH" ||
                      key === "QUIETER_BUILD_ID" ||
                      key.startsWith("SST_RESOURCE_")
                  )
                )
              ),
          },
        }
      : undefined
  );
  const legacyBuildCommand = hosted
    ? `vp exec node ../../scripts/prepared-web-build.ts ${$cli.command}`
    : "vp run build";
  const web = new RetainedWebTanStackStart("Web", {
    buildCommand: reuseWebBuild ? "true" : legacyBuildCommand,
    dev: { command: "vp run dev" },
    domain: resolveWebDomain(),
    environment: legacyWebEnvironment,
    link: releaseLinks,
    path: webSitePath,
    transform: {
      server(args) {
        args.build = cloudflareWorkerBuild;
        args.compatibility = {
          date: COMPATIBILITY_DATE,
          flags: ["nodejs_compat", "global_fetch_strictly_public"],
        };
        args.transform = {
          worker(workerArgs) {
            workerArgs.observability = cloudflareWorkerObservability;
            if (publicServices !== null) {
              const siteBindings = [
                {
                  name: "PublicSite",
                  service: publicServices.publicSite,
                  type: "service" as const,
                },
                {
                  name: "MailApi",
                  service: publicServices.mailApi,
                  type: "service" as const,
                },
                {
                  name: "Mcp",
                  service: publicServices.mcp,
                  type: "service" as const,
                },
              ];
              if (deployment === null) {
                workerArgs.bindings = $util
                  .output(workerArgs.bindings ?? [])
                  .apply((bindings) => [...bindings, ...siteBindings]);
                return;
              }

              workerArgs.bindings = $util
                .output(workerArgs.bindings ?? [])
                .apply((bindings) => [
                  ...bindings.filter(
                    (binding) =>
                      binding.type === "service" ||
                      binding.name === "SST_RESOURCE_SentryDsn" ||
                      binding.name === "SENTRY_ENVIRONMENT" ||
                      binding.name === "QUIETER_WEB_DEPLOYMENT" ||
                      binding.name === "SST_RESOURCE_App"
                  ),
                  ...releaseSlots.map(({ componentName, serviceName }) => ({
                    name: componentName,
                    service: serviceName,
                    type: "service" as const,
                  })),
                  ...siteBindings,
                  ...(nativeWeb === null || nativeBootstrap
                    ? []
                    : [
                        {
                          bucketName: nativeWeb.assetBucket,
                          name: "WebReleaseAssets",
                          type: "r2_bucket" as const,
                        },
                        {
                          name: "WebApp",
                          service: nativeWeb.scriptName,
                          type: "service" as const,
                        },
                        {
                          name: "WebAppScriptName",
                          text: nativeWeb.scriptName,
                          type: "plain_text" as const,
                        },
                        {
                          name: "WebReleaseProbeToken",
                          text: nativeWeb.probeToken,
                          type: "secret_text" as const,
                        },
                      ]),
                ]);
            }
          },
        };
        if (deployment !== null) {
          args.assets = undefined;
          args.handler = "packages/cloudflare/src/web-router.ts";
          // Keep legacy IAM resources until the old app has stopped serving traffic.
          args.link =
            deployment.manifest.previous === null &&
            deployment.updateSlot !== null
              ? [...links, nativeBindings.sentrySecret]
              : [nativeBindings.sentrySecret];
          args.environment = {
            // SST resolves compatibility before buildPlan creates the releases.
            QUIETER_WEB_DEPLOYMENT:
              promotionManifest ?? JSON.stringify(deployment.manifest),
            SENTRY_ENVIRONMENT: sentryEnvironment,
          };
        }
      },
    },
  });
  return {
    mailApiWorker: publicServices?.mailApi,
    mcpWorker: publicServices?.mcp,
    nativeWebWorkerId: nativeWeb?.workerId,
    publicSiteWorker: publicServices?.publicSite,
    url: web.url,
  };
};
