import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

import {
  actionReleaseEnvironmentSchema,
  createDeploymentVerificationEnv,
  DEPLOYMENT_STATUS_PATH,
  deploymentStatusSchema,
  PERSONAL_ACTION_PROTOCOL,
} from "@quieter/env/deployment";
import { z } from "zod";

import { GMAIL_PROCESSING_REGION } from "../infra/gmail-processing-region.ts";
import {
  getWebReleaseServiceName,
  WEB_RELEASE_SLOTS,
} from "../infra/web-release-scope.ts";

const targetsSchema = z.object({
  actionDeploymentTargets: z.object({
    lambdas: z.object({
      mailInbound: z.string().min(1),
      mailReceipt: z.string().min(1),
    }),
    workers: z.object({
      gmailMaintenance: z.string().regex(/^[\w-]+$/u),
      gmailProcessing: z.string().regex(/^[\w-]+$/u),
      gmailRealtime: z.string().regex(/^[\w-]+$/u),
      mailMaintenance: z.string().regex(/^[\w-]+$/u),
      mcp: z
        .string()
        .regex(/^[\w-]+$/u)
        .optional(),
    }),
  }),
  mailApiWorker: z
    .string()
    .regex(/^[\w-]+$/u)
    .optional(),
  mailDispatchWorker: z
    .string()
    .regex(/^[\w-]+$/u)
    .optional(),
  publicSiteWorker: z
    .string()
    .regex(/^[\w-]+$/u)
    .optional(),
  stage: z.literal("production"),
});

const subdomainSchema = z.object({
  enabled: z.boolean(),
  previews_enabled: z.boolean(),
});
const processingPlacementSchema = z.object({
  placement: z.object({
    mode: z.literal("targeted"),
    target: z.tuple([z.object({ region: z.literal(GMAIL_PROCESSING_REGION) })]),
  }),
});
const workerListSchema = z.array(
  z.object({ id: z.string(), placement: z.unknown().optional() })
);

const createWorkersApi =
  ({ account, token }: { account: string; token: string }) =>
  async (route: string, options?: RequestInit): Promise<unknown> => {
    const headers = new Headers(options?.headers);
    headers.set("authorization", `Bearer ${token}`);
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/workers/${route}`,
      { ...options, headers, signal: AbortSignal.timeout(20_000) }
    );
    const { result, success } = z
      .object({ result: z.unknown().optional(), success: z.boolean() })
      .parse(await response.json());
    if (!response.ok || !success) {
      throw new Error(
        `Cloudflare Workers request failed for ${route}: HTTP ${response.status}`
      );
    }
    return result;
  };

export const checkActionDeployment = async (input: {
  account: string;
  legacyMcpInventory?: boolean;
  buildId: string;
  sourceCommit: string;
  token: string;
  outputsFile: string;
  evidenceFile: string;
}) => {
  const { actionDeploymentTargets: targets } = targetsSchema.parse(
    JSON.parse(await readFile(input.outputsFile, "utf-8"))
  );
  if (targets.workers.mcp === undefined && input.legacyMcpInventory !== true) {
    throw new Error(
      "Missing MCP Worker in the deployed Action consumer inventory."
    );
  }
  const api = createWorkersApi(input);
  const activeVersion = async (script: string) => {
    const { deployments } = z
      .object({
        deployments: z.array(
          z.object({
            created_on: z.iso.datetime({ offset: true }),
            versions: z.array(
              z.object({ percentage: z.number(), version_id: z.uuid() })
            ),
          })
        ),
      })
      .parse(await api(`scripts/${script}/deployments`));
    const [active] = deployments.toSorted((a, b) =>
      b.created_on.localeCompare(a.created_on)
    );
    if (
      active?.versions.length !== 1 ||
      active.versions[0]?.percentage !== 100
    ) {
      throw new Error(
        `Action consumer ${script} must have one active version at 100%.`
      );
    }
    return {
      deployedAt: active.created_on,
      version: active.versions[0].version_id,
    };
  };
  const response = await fetch(
    `https://quieter.email${DEPLOYMENT_STATUS_PATH}`,
    {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    }
  );
  if (!response.ok) {
    throw new Error("Cannot verify published Action release routing.");
  }
  const manifest = deploymentStatusSchema.parse(await response.json());
  if (
    manifest.current.buildId !== input.buildId ||
    manifest.current.protocol !== PERSONAL_ACTION_PROTOCOL ||
    (manifest.previous !== null &&
      manifest.previous.protocol !== PERSONAL_ACTION_PROTOCOL)
  ) {
    throw new Error(
      "The web router still exposes an incompatible Action release."
    );
  }
  const workerTargets = [
    ...Object.entries(targets.workers).map(([role, script]) => ({
      buildId: input.buildId,
      private: role === "gmailProcessing" || role === "mcp",
      role,
      script,
    })),
    ...WEB_RELEASE_SLOTS.map(({ serviceName, slot }) => ({
      buildId:
        manifest.previous?.slot === slot
          ? manifest.previous.buildId
          : input.buildId,
      private: true,
      role: `web-${slot}`,
      script: serviceName,
    })),
  ];
  const workers = await Promise.all(
    workerTargets.map(async (target) => {
      const { deployedAt, version } = await activeVersion(target.script);
      const deployed = z
        .object({
          id: z.uuid(),
          resources: z.object({
            bindings: z.array(
              z.object({
                name: z.string(),
                service: z.string().optional(),
                text: z.string().optional(),
                type: z.string(),
              })
            ),
          }),
        })
        .parse(await api(`scripts/${target.script}/versions/${version}`));
      const stamp = actionReleaseEnvironmentSchema.parse(
        Object.fromEntries(
          deployed.resources.bindings
            .filter((binding) => binding.type === "plain_text")
            .map((binding) => [binding.name, binding.text])
        )
      );
      if (
        deployed.id !== version ||
        stamp.QUIETER_BUILD_ID !== target.buildId
      ) {
        throw new Error(
          `Action consumer ${target.role} has not deployed the expected build.`
        );
      }
      if (
        target.role === "gmailRealtime" &&
        !deployed.resources.bindings.some(
          (binding) =>
            binding.name === "GmailProcessingWorker" &&
            binding.type === "service" &&
            binding.service === targets.workers.gmailProcessing
        )
      ) {
        throw new Error(
          "The Gmail queue consumer has no verified processor binding."
        );
      }
      if (target.role === "gmailProcessing") {
        const scripts = workerListSchema.parse(await api("scripts"));
        processingPlacementSchema.parse(
          scripts.find((script) => script.id === target.script)
        );
      }
      if (target.private) {
        const subdomain = subdomainSchema.parse(
          await api(`scripts/${target.script}/subdomain`)
        );
        if (subdomain.enabled || subdomain.previews_enabled) {
          throw new Error(
            `Private Worker ${target.role} exposes a workers.dev URL.`
          );
        }
      }
      const current = await activeVersion(target.script);
      if (current.version !== version || current.deployedAt !== deployedAt) {
        throw new Error(
          `Action consumer ${target.role} changed during verification.`
        );
      }
      return {
        buildId: stamp.QUIETER_BUILD_ID,
        deployedAt,
        role: target.role,
        script: target.script,
        version,
      };
    })
  );
  const lambdas = await Promise.all(
    Object.entries(targets.lambdas).map(async ([role, arn]) => {
      // oxlint-disable-next-line promise/avoid-new -- Node execFile exposes a callback API.
      const stdout = await new Promise<string>((resolve, reject) => {
        execFile(
          "aws",
          [
            "lambda",
            "get-function-configuration",
            "--function-name",
            arn,
            "--query",
            "{buildId:Environment.Variables.QUIETER_BUILD_ID,protocol:Environment.Variables.QUIETER_ACTION_PROTOCOL,state:State,update:LastUpdateStatus,revision:RevisionId,code:CodeSha256}",
            "--output",
            "json",
            "--no-cli-pager",
          ],
          { timeout: 30_000 },
          (error, output) => {
            if (error) {
              reject(
                new Error(`Cannot verify deployed Action consumer ${role}.`, {
                  cause: error,
                })
              );
            } else {
              resolve(output);
            }
          }
        );
      });
      const deployed = z
        .object({
          buildId: z.literal(input.buildId),
          code: z.string().min(1),
          protocol: z.literal(PERSONAL_ACTION_PROTOCOL),
          revision: z.string().min(1),
          state: z.literal("Active"),
          update: z.literal("Successful"),
        })
        .parse(JSON.parse(stdout));
      return { ...deployed, arn, role };
    })
  );
  const evidence = {
    buildId: input.buildId,
    lambdas,
    protocol: PERSONAL_ACTION_PROTOCOL,
    sourceCommit: input.sourceCommit,
    verifiedAt: new Date().toISOString(),
    workers,
  };
  await writeFile(input.evidenceFile, JSON.stringify(evidence, null, 2), {
    flag: "wx",
  });
  process.stdout.write(
    `Verified all Action producers, executor, and private web slots for ${input.buildId}.\n`
  );
  return evidence;
};

export const securePrivateReleaseWorkers = async (input: {
  account: string;
  staging?: boolean;
  outputsFile: string;
  token: string;
}) => {
  const {
    actionDeploymentTargets: targets,
    mailApiWorker,
    mailDispatchWorker,
    publicSiteWorker,
  } = targetsSchema
    .extend({
      stage: z.literal(input.staging === true ? "staging" : "production"),
    })
    .parse(JSON.parse(await readFile(input.outputsFile, "utf-8")));
  const api = createWorkersApi(input);
  const releases = WEB_RELEASE_SLOTS.map(({ serviceName, slot }) =>
    input.staging === true
      ? getWebReleaseServiceName("staging", slot)
      : serviceName
  );
  const privateWorkers = [
    ...releases,
    targets.workers.gmailProcessing,
    ...[
      mailApiWorker,
      mailDispatchWorker,
      publicSiteWorker,
      targets.workers.mcp,
    ].filter((worker) => worker !== undefined),
  ];
  if (
    input.staging === true &&
    privateWorkers.some((name) => !name.startsWith("quieter-staging-"))
  ) {
    throw new Error("Unexpected Worker in staging outputs.");
  }
  await Promise.all(
    privateWorkers.map(async (serviceName) => {
      const route = `scripts/${serviceName}/subdomain`;
      const subdomain = subdomainSchema.parse(await api(route));
      if (subdomain.enabled || subdomain.previews_enabled) {
        await api(route, {
          body: JSON.stringify({ enabled: false, previews_enabled: false }),
          headers: { "content-type": "application/json" },
          method: "POST",
        });
      }
    })
  );
  const scripts = workerListSchema.parse(await api("scripts"));
  const processor = scripts.find(
    ({ id }) => id === targets.workers.gmailProcessing
  );
  if (processingPlacementSchema.safeParse(processor).success) {
    return;
  }
  const settings = new FormData();
  settings.set(
    "settings",
    new Blob(
      [JSON.stringify({ placement: { region: GMAIL_PROCESSING_REGION } })],
      { type: "application/json" }
    )
  );
  try {
    await api(`scripts/${targets.workers.gmailProcessing}/settings`, {
      body: settings,
      method: "PATCH",
    });
  } catch (error) {
    throw new Error("Cannot configure private Gmail processor placement.", {
      cause: error,
    });
  }
};

if (import.meta.main) {
  const env = createDeploymentVerificationEnv();
  const [mode, outputsFile, evidenceFile] = process.argv.slice(2);
  if (mode === "secure-private-releases" || mode === "secure-private-staging") {
    await securePrivateReleaseWorkers({
      account: env.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
      outputsFile: outputsFile ?? ".sst/outputs.json",
      staging: mode === "secure-private-staging",
      token: env.CLOUDFLARE_API_TOKEN,
    });
  } else if (mode === "verify") {
    await checkActionDeployment({
      account: env.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
      buildId: env.QUIETER_BUILD_ID,
      evidenceFile: evidenceFile ?? "action-deployment-evidence.json",
      outputsFile: outputsFile ?? ".sst/outputs.json",
      sourceCommit: env.GITHUB_SHA,
      token: env.CLOUDFLARE_API_TOKEN,
    });
  } else {
    throw new Error(
      "Usage: check-action-deployment.ts secure-private-releases|secure-private-staging|verify [outputs-file] [evidence-file]"
    );
  }
}
