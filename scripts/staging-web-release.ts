import { mkdir, writeFile } from "node:fs/promises";

import {
  createDeploymentVerificationEnv,
  PERSONAL_ACTION_PROTOCOL,
  WEB_API_VERSION,
  webReleasePlanSchema,
} from "@quieter/env/deployment";
import { z } from "zod";

import { createCloudflareReleases } from "./cloudflare-releases.ts";
import { prepareWebRelease, verifyWebRelease } from "./web-release.ts";

const env = createDeploymentVerificationEnv();
const hostname = "staging.quieter.email";
const input = {
  buildId: env.QUIETER_BUILD_ID,
  origin: `https://${hostname}`,
  planFile: ".sst/web-deployment.json",
};
const mode = z.enum(["prepare", "verify"]).parse(process.argv[2]);
const bootstrap = process.argv[3] === "--bootstrap";
const api = createCloudflareReleases(env);
const domains = z
  .array(
    z.object({
      hostname: z.literal(hostname),
      service: z.string().startsWith("quieter-staging-"),
    })
  )
  .max(1)
  .parse(await api.cloudflare(`domains?hostname=${hostname}`));

if (bootstrap) {
  if (domains.length !== 0) {
    throw new Error(
      "Staging already has a web router. Deploy without bootstrap."
    );
  }
  if (mode === "prepare") {
    const plan = webReleasePlanSchema.parse({
      manifest: {
        current: {
          apiVersion: WEB_API_VERSION,
          buildId: input.buildId,
          protocol: PERSONAL_ACTION_PROTOCOL,
          slot: "a",
        },
        previous: null,
      },
      sourceBuildId: null,
      sourceDeployment: null,
      updateSlot: "a",
    });
    await mkdir(".sst", { recursive: true });
    await writeFile(input.planFile, JSON.stringify(plan), { flag: "wx" });
  }
} else {
  if (domains.length !== 1) {
    throw new Error(
      "No staging router. Bootstrap the first deployment manually."
    );
  }
  if (mode === "prepare") {
    await prepareWebRelease(input);
  } else {
    await verifyWebRelease(input);
  }
}
