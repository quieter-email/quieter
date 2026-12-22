import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  createDeploymentVerificationEnv,
  DEPLOYMENT_STATUS_PATH,
  PERSONAL_ACTION_PROTOCOL,
  WEB_API_VERSION,
  deploymentStatusSchema,
  webReleasePlanSchema,
} from "@quieter/env/deployment";
import type { DeploymentManifest } from "@quieter/env/deployment";
import type { z } from "zod";

import { STAGING_WEB_RELEASE_SLOTS } from "../infra/web-release-scope.ts";
import { createCloudflareReleases } from "./cloudflare-releases.ts";
import {
  hasWebAppChanges,
  readWebReleaseChanges,
} from "./web-release-inputs.ts";

const readWebRelease = async (origin: string) => {
  const options = {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  } as const;
  const [response, marker] = await Promise.all([
    fetch(new URL(DEPLOYMENT_STATUS_PATH, origin), options),
    fetch(new URL("/assets/build-id.txt", origin), options),
  ]);
  let deployment: z.infer<typeof deploymentStatusSchema> | null = null;
  if (response.status !== 404) {
    if (
      !response.ok ||
      response.headers.get("content-type")?.includes("application/json") !==
        true
    ) {
      throw new Error("Cannot read the active web deployment.");
    }
    deployment = deploymentStatusSchema.parse(await response.json());
  }
  let sourceBuildId = null;
  if (marker.status !== 404) {
    if (!marker.ok) {
      throw new Error("Cannot read the current web release marker.");
    }
    const contentType = marker.headers.get("content-type") ?? "";
    if (contentType.includes("text/plain")) {
      const markerText = await marker.text();
      sourceBuildId = webReleasePlanSchema.shape.sourceBuildId.parse(
        markerText.trim()
      );
    } else if (!contentType.includes("text/html")) {
      throw new Error(
        "The current web release marker has an unexpected format."
      );
    }
  }
  if (deployment !== null && sourceBuildId !== deployment.current.buildId) {
    throw new Error(
      "The web deployment changed while reading its release marker."
    );
  }
  return { deployment, sourceBuildId };
};

export const prepareWebRelease = async (input: {
  origin: string;
  buildId: string;
  head?: string;
  planFile: string;
  stagingManifest?: DeploymentManifest;
  readRetainedManifest?: () => Promise<DeploymentManifest>;
}) => {
  const { origin, head, planFile } = input;
  const { deployment: previous, sourceBuildId } = await readWebRelease(origin);
  if (previous?.current.versionId !== undefined) {
    throw new Error(
      "The live web build uses native Worker versions. Use the native release or recovery workflow."
    );
  }
  const buildId =
    head !== undefined &&
    previous?.current.protocol === PERSONAL_ACTION_PROTOCOL &&
    !hasWebAppChanges(readWebReleaseChanges(previous.current.buildId, head))
      ? previous.current.buildId
      : input.buildId;
  let updateSlot: DeploymentManifest["current"]["slot"] | null =
    previous?.current.slot === "a" ? "b" : "a";
  const { stagingManifest } = input;
  if (stagingManifest) {
    const free = STAGING_WEB_RELEASE_SLOTS.find(
      ({ slot }) =>
        slot !== stagingManifest.current.slot &&
        slot !== stagingManifest.previous?.slot
    );
    if (
      !free ||
      previous?.current.buildId !== stagingManifest.current.buildId ||
      previous.current.slot !== stagingManifest.current.slot ||
      previous.previous?.slot === free.slot
    ) {
      throw new Error(
        "The staging router and public deployment disagree. Prepare a fresh release."
      );
    }
    updateSlot = free.slot;
  }
  if (previous?.current.buildId === buildId) {
    updateSlot = null;
  }
  let manifest =
    updateSlot === null && previous !== null
      ? { current: previous.current, previous: previous.previous }
      : {
          current: {
            apiVersion: WEB_API_VERSION,
            buildId,
            protocol: PERSONAL_ACTION_PROTOCOL,
            slot: updateSlot,
          },
          previous:
            previous === null ||
            previous.current.protocol !== PERSONAL_ACTION_PROTOCOL
              ? null
              : {
                  ...previous.current,
                  expiresAt: previous.serverTime + 12 * 60 * 60 * 1000,
                },
        };
  if (updateSlot === null && input.readRetainedManifest !== undefined) {
    const retained = await input.readRetainedManifest();
    if (
      retained.current.buildId !== buildId ||
      retained.current.slot !== previous?.current.slot
    ) {
      throw new Error("The active web release changed during preparation.");
    }
    // The public status hides expired predecessors. Preserve the stored binding.
    manifest = retained;
  }
  const plan = webReleasePlanSchema.parse({
    manifest,
    sourceBuildId,
    sourceDeployment: previous?.current ?? null,
    updateSlot,
  });
  await mkdir(path.dirname(planFile), { recursive: true });
  await writeFile(planFile, JSON.stringify(plan), { flag: "wx" });
  process.stdout.write(
    `Prepared web release ${plan.manifest.current.buildId} in slot ${plan.manifest.current.slot}.\n`
  );
};

export const verifyWebRelease = async (input: {
  origin: string;
  buildId: string;
  planFile: string;
  stagingManifest?: DeploymentManifest;
}) => {
  const plan = webReleasePlanSchema.parse(
    JSON.parse(await readFile(input.planFile, "utf-8"))
  );
  if (plan.manifest.current.buildId !== input.buildId) {
    throw new Error("The prepared web routing belongs to another build.");
  }
  const { deployment, sourceBuildId } = await readWebRelease(input.origin);
  const { stagingManifest } = input;
  if (
    stagingManifest &&
    (plan.sourceDeployment?.buildId !== stagingManifest.current.buildId ||
      plan.sourceDeployment.slot !== stagingManifest.current.slot ||
      plan.updateSlot === null ||
      plan.updateSlot === stagingManifest.current.slot ||
      plan.updateSlot === stagingManifest.previous?.slot ||
      plan.updateSlot === deployment?.previous?.slot)
  ) {
    throw new Error("The staging release slot is no longer safe to update.");
  }
  const expected =
    plan.updateSlot === null
      ? plan.manifest.current
      : (plan.sourceDeployment ?? plan.manifest.previous);
  if (
    sourceBuildId !== plan.sourceBuildId ||
    (deployment === null
      ? expected !== null
      : expected === null ||
        deployment.current.buildId !== expected.buildId ||
        deployment.current.slot !== expected.slot)
  ) {
    throw new Error(
      "The active web deployment changed after preparation. Start a fresh deployment before applying migrations."
    );
  }
  process.stdout.write("The captured web predecessor is still active.\n");
};

if (import.meta.main) {
  const [mode, origin, buildId, planFile = ".sst/web-deployment.json", head] =
    process.argv.slice(2);
  if (!origin || !buildId || (mode !== "prepare" && mode !== "verify")) {
    throw new Error(
      "Usage: web-release.ts prepare|verify <origin> <build-id> [plan-file] [head]"
    );
  }
  if (mode === "prepare") {
    await prepareWebRelease({
      buildId,
      head,
      origin,
      planFile,
      readRetainedManifest:
        head === undefined
          ? undefined
          : async () =>
              await createCloudflareReleases(
                createDeploymentVerificationEnv()
              ).readLegacyManifest(),
    });
  } else {
    await verifyWebRelease({ buildId, origin, planFile });
  }
}
