import { mkdir, writeFile } from "node:fs/promises";

import {
  createDeploymentVerificationEnv,
  PERSONAL_ACTION_PROTOCOL,
  WEB_API_VERSION,
  webReleasePlanSchema,
} from "@quieter/env/deployment";
import { getStagingDomain } from "@quieter/env/sst";
import { z } from "zod";

import { createCloudflareReleases } from "./cloudflare-releases.ts";
import { prepareWebRelease, verifyWebRelease } from "./web-release.ts";

const env = createDeploymentVerificationEnv();
const hostname = getStagingDomain();
const input = {
  buildId: env.QUIETER_BUILD_ID,
  origin: `https://${hostname}`,
  planFile: ".sst/web-deployment.json",
};
const mode = z.enum(["prepare", "verify"]).parse(process.argv[2]);
const bootstrap = process.argv[3] === "--bootstrap";
const api = createCloudflareReleases(env);
const zoneUrl = new URL("https://api.cloudflare.com/client/v4/zones");
zoneUrl.searchParams.set("account.id", env.CLOUDFLARE_DEFAULT_ACCOUNT_ID);
zoneUrl.searchParams.set("name", hostname);
zoneUrl.searchParams.set("status", "active");
const zones = await fetch(zoneUrl, {
  headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
  redirect: "error",
  signal: AbortSignal.timeout(20_000),
});
const zone = z.object({
  account: z.object({ id: z.literal(env.CLOUDFLARE_DEFAULT_ACCOUNT_ID) }),
  name: z.literal(hostname),
  status: z.literal("active"),
});
if (
  !zones.ok ||
  !z
    .object({ result: z.tuple([zone]), success: z.literal(true) })
    .safeParse(await zones.json()).success
) {
  throw new Error(
    "The staging zone must be active in the staging Cloudflare account."
  );
}
const domains = z
  .array(
    z.object({
      hostname: z.literal(hostname),
      service: z.string().regex(/^quieter-staging-[\w-]+$/u),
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
  const router = domains.at(0);
  if (router === undefined) {
    throw new Error(
      "No staging router. Bootstrap the first deployment manually."
    );
  }
  // Public status can omit an unverified predecessor. The deployed binding
  // is the authority on which Workers are still in use.
  const stagingManifest = await api.readRouterManifest(router.service);
  if (mode === "prepare") {
    await prepareWebRelease({ ...input, stagingManifest });
  } else {
    await verifyWebRelease({ ...input, stagingManifest });
  }
}
