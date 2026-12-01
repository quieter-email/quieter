import { readFile, writeFile } from "node:fs/promises";

import { createDeploymentVerificationEnv } from "@quieter/env/deployment";
import { z } from "zod";

import {
  PRODUCTION_PUBLIC_SITE_WORKER,
  readPublicSiteBuild,
} from "../infra/public-site-build.ts";
import { checkPublicSiteWithRetry } from "./check-deployment.ts";
import { createCloudflareReleases } from "./cloudflare-releases.ts";

const [mode] = process.argv.slice(2);
const { cloudflare, getDeployment, getVersion } = createCloudflareReleases(
  createDeploymentVerificationEnv()
);
const worker = PRODUCTION_PUBLIC_SITE_WORKER;
const receipt = ".sst/public-site-release.json";
const origin = "https://quieter.email";
const previousVersionSchema = z.uuid().nullable();

if (mode === "record") {
  const workers = z
    .array(z.object({ id: z.string() }))
    .parse(await cloudflare("scripts"));
  const previous = workers.some(({ id }) => id === worker)
    ? await getDeployment(worker)
    : null;
  await writeFile(receipt, JSON.stringify(previous?.current ?? null));
} else if (mode === "verify") {
  const previous = previousVersionSchema.parse(
    JSON.parse(await readFile(receipt, "utf-8"))
  );
  const candidate = await getDeployment(worker);
  if (!candidate) {
    throw new Error("The public site Worker has no active deployment.");
  }

  try {
    const version = await getVersion(worker, candidate.current);
    const deployedDigest = version.resources.bindings.find(
      ({ name }) => name === "QUIETER_PUBLIC_SITE_DIGEST"
    )?.text;
    if (deployedDigest !== readPublicSiteBuild().digest) {
      throw new Error(
        "The public site Worker version differs from the prepared build."
      );
    }
    await checkPublicSiteWithRetry(origin);
    process.stdout.write(`Verified public site Worker ${candidate.current}.\n`);
  } catch (error) {
    if (previous === null || previous === candidate.current) {
      throw error;
    }
    const live = await getDeployment(worker);
    if (live?.id !== candidate.id) {
      throw new Error("The public site deployment changed before recovery.", {
        cause: error,
      });
    }
    await cloudflare(`scripts/${worker}/deployments`, {
      annotations: {
        "workers/message":
          "Restore previous public site after failed verification",
      },
      strategy: "percentage",
      versions: [{ percentage: 100, version_id: previous }],
    });
    await checkPublicSiteWithRetry(origin);
    throw new Error(
      `Restored public site Worker ${previous} after verification failed.`,
      {
        cause: error,
      }
    );
  }
} else {
  throw new Error("Usage: public-site-release.ts record|verify");
}
