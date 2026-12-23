import { mkdir, writeFile } from "node:fs/promises";

import {
  createDeploymentVerificationEnv,
  PERSONAL_ACTION_PROTOCOL,
  WEB_API_VERSION,
  webReleasePlanSchema,
} from "@quieter/env/deployment";
import { hostedZone, stagingDomain as hostname } from "@quieter/env/sst";
import { z } from "zod";

import { createCloudflareReleases } from "./cloudflare-releases.ts";
import { prepareWebRelease, verifyWebRelease } from "./web-release.ts";

const env = createDeploymentVerificationEnv();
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
zoneUrl.searchParams.set("name", hostedZone);
zoneUrl.searchParams.set("status", "active");
const zones = await fetch(zoneUrl, {
  headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
  redirect: "error",
  signal: AbortSignal.timeout(20_000),
});
const zone = z.object({
  account: z.object({ id: z.literal(env.CLOUDFLARE_DEFAULT_ACCOUNT_ID) }),
  name: z.literal(hostedZone),
  status: z.literal("active"),
});
if (
  !zones.ok ||
  !z
    .object({ result: z.tuple([zone]), success: z.literal(true) })
    .safeParse(await zones.json()).success
) {
  throw new Error(
    "The quieter.email zone must be active in the configured Cloudflare account."
  );
}
const readBinding = async (host: string) =>
  z
    .array(
      z.object({
        hostname: z.literal(host),
        service: z.string().regex(/^quieter-staging-[\w-]+$/u),
      })
    )
    .max(1)
    .parse(await api.cloudflare(`domains?hostname=${host}`))
    .at(0);

// All three custom domains share the production zone. Reject a foreign
// service on any of them before SST can change a binding.
const [router] = await Promise.all([
  readBinding(hostname),
  readBinding(`staging-updates.${hostedZone}`),
  readBinding(`staging-dispatch.${hostedZone}`),
]);

if (bootstrap) {
  if (router !== undefined) {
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
