import { z } from "zod";

export const WEB_API_VERSION = "1";
export const WEB_API_VERSION_HEADER = "x-quieter-api-version";
export const DEPLOYMENT_BUILD_HEADER = "x-quieter-build-id";
export const DEPLOYMENT_RELOAD_HEADER = "x-quieter-reload";
export const DEPLOYMENT_STATUS_PATH = "/assets/deployment.json";
export const DEPLOYMENT_STATUS_REASON_HEADER = "x-quieter-deployment-status";
export const DEPLOYMENT_ASSET_PREFIX = "/_releases/";
export const DEPLOYMENT_PROBE_HEADER = "x-quieter-release-probe";
export const DEPLOYMENT_VERSION_HEADER = "x-quieter-release-version";
export const DEPLOYMENT_BOOTSTRAP_HEADER = "x-quieter-web-bootstrap";

export const PERSONAL_ACTION_PROTOCOL = "personal-actions-v1";

export const actionReleaseEnvironmentSchema = z.object({
  QUIETER_ACTION_PROTOCOL: z.literal(PERSONAL_ACTION_PROTOCOL),
  QUIETER_BUILD_ID: z.string().regex(/^[\w.-]{1,128}$/u),
});

const deploymentBuildSchema = z.object({
  apiVersion: z.string().min(1).optional(),
  buildId: z.string().regex(/^[\w.-]{1,128}$/u),
  protocol: z.string().min(1).optional(),
  slot: z.enum(["a", "b", "c"]),
  versionId: z.uuid().optional(),
});

const previousDeploymentSchema = deploymentBuildSchema
  .extend({ expiresAt: z.number().int().nonnegative() })
  .nullable();

export const deploymentManifestSchema = z
  .object({
    current: deploymentBuildSchema,
    previous: previousDeploymentSchema,
  })
  .refine(
    ({ current, previous }) =>
      previous === null ||
      (previous.buildId !== current.buildId && previous.slot !== current.slot),
    { message: "Web releases must use different builds and slots." }
  );

export const deploymentStatusSchema = deploymentManifestSchema.safeExtend({
  serverTime: z.number().int().nonnegative(),
  unverifiedPreviousBuildId: deploymentBuildSchema.shape.buildId.optional(),
});

export const nativeWebReleaseSchema = deploymentBuildSchema
  .pick({ slot: true })
  .extend({ previous: previousDeploymentSchema });

export const webReleaseProbeSchema = deploymentBuildSchema
  .pick({ buildId: true })
  .extend({ versionId: z.union([z.uuid(), z.literal("legacy")]) });

export const createNativeWebDeploymentEnv = (
  runtime: Record<string, unknown>,
  buildId: string
) => {
  const release = nativeWebReleaseSchema.parse(
    JSON.parse(z.string().parse(runtime.QUIETER_WEB_RELEASE))
  );
  const version = z
    .object({ id: z.uuid() })
    .parse(runtime.QUIETER_WORKER_VERSION);
  return deploymentManifestSchema.parse({
    current: {
      apiVersion: WEB_API_VERSION,
      buildId,
      protocol: PERSONAL_ACTION_PROTOCOL,
      slot: release.slot,
      versionId: version.id,
    },
    previous: release.previous,
  });
};

export const webReleasePlanSchema = z
  .object({
    manifest: deploymentManifestSchema,
    sourceBuildId: deploymentBuildSchema.shape.buildId.nullable(),
    sourceDeployment: deploymentBuildSchema.nullable().optional(),
    updateSlot: deploymentBuildSchema.shape.slot.nullable(),
  })
  .refine(
    ({ manifest, updateSlot }) =>
      updateSlot === null || updateSlot === manifest.current.slot,
    { message: "The updated release slot must match the current build." }
  )
  .refine(
    ({ manifest, sourceBuildId, updateSlot }) =>
      updateSlot === null
        ? sourceBuildId === manifest.current.buildId
        : manifest.previous === null ||
          sourceBuildId === manifest.previous.buildId,
    { message: "The release source must match the captured active build." }
  );

export type DeploymentManifest = z.infer<typeof deploymentManifestSchema>;

export const createWebDeploymentEnv = (
  runtime: Record<string, unknown>
): DeploymentManifest => {
  const configuration = z.string().parse(runtime.QUIETER_WEB_DEPLOYMENT);
  return deploymentManifestSchema.parse(JSON.parse(configuration));
};

export const createDeploymentVerificationEnv = (
  runtime: Record<string, unknown> = process.env
) =>
  z
    .object({
      CLOUDFLARE_API_TOKEN: z.string().min(1),
      CLOUDFLARE_DEFAULT_ACCOUNT_ID: z.string().regex(/^[a-f0-9]{32}$/u),
      GITHUB_SHA: z.string().regex(/^[a-f0-9]{40}$/u),
      QUIETER_BUILD_ID: actionReleaseEnvironmentSchema.shape.QUIETER_BUILD_ID,
    })
    .parse(runtime);

export const createActionCutoverRecoveryEnv = (
  runtime: Record<string, unknown> = process.env
) =>
  z
    .object({
      CI: z.literal("true"),
      CLOUDFLARE_API_TOKEN: z.string().min(1),
      CLOUDFLARE_DEFAULT_ACCOUNT_ID: z.string().regex(/^[a-f0-9]{32}$/u),
      DEPLOYMENT_ATTEMPT: z.coerce.number().int().positive(),
      DEPLOYMENT_RUN: z.coerce.number().int().positive(),
      GITHUB_ACTIONS: z.literal("true"),
      GITHUB_EVENT_NAME: z.literal("workflow_dispatch"),
      GITHUB_REF: z.literal("refs/heads/main"),
      GITHUB_REF_PROTECTED: z.literal("true"),
      GITHUB_REPOSITORY: z.literal("quieter-email/quieter"),
      GITHUB_RUN_ATTEMPT: z.string().regex(/^[1-9]\d*$/u),
      GITHUB_RUN_ID: z.string().regex(/^[1-9]\d*$/u),
      GITHUB_WORKFLOW_REF: z.literal(
        "quieter-email/quieter/.github/workflows/action-cutover-recovery.yml@refs/heads/main"
      ),
    })
    .parse(runtime);
