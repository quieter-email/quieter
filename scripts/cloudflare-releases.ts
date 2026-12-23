import { deploymentManifestSchema } from "@quieter/env/deployment";
import { z } from "zod";

export const cloudflareDeploymentSchema = z.object({
  created_on: z.iso.datetime({ offset: true }),
  id: z.uuid(),
  versions: z.array(z.object({ percentage: z.number(), version_id: z.uuid() })),
});
export const versionSchema = z.object({
  annotations: z.record(z.string(), z.string()).optional(),
  id: z.uuid(),
  resources: z.object({
    bindings: z.array(
      z.object({ name: z.string(), text: z.string().optional() })
    ),
  }),
});

export const createCloudflareReleases = (env: {
  CLOUDFLARE_API_TOKEN: string;
  CLOUDFLARE_DEFAULT_ACCOUNT_ID: string;
}) => {
  const cloudflare = async (route: string, body?: unknown) => {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_DEFAULT_ACCOUNT_ID}/workers/${route}`,
      {
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: {
          authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
          "content-type": "application/json",
        },
        method: body === undefined ? "GET" : "POST",
        signal: AbortSignal.timeout(30_000),
      }
    );
    const envelope = z.object({ result: z.unknown(), success: z.boolean() });
    if (!response.ok) {
      throw new Error(
        `Cloudflare request failed for ${route} (HTTP ${response.status}).`
      );
    }
    const result = envelope.parse(await response.json());
    if (!result.success) {
      throw new Error(`Cloudflare request failed for ${route}.`);
    }
    return result.result;
  };

  const getDeployment = async (script: string) => {
    const { deployments } = z
      .object({ deployments: z.array(cloudflareDeploymentSchema) })
      .parse(await cloudflare(`scripts/${script}/deployments`));
    const [active] = deployments.toSorted((left, right) =>
      right.created_on.localeCompare(left.created_on)
    );
    if (active === undefined) {
      return null;
    }
    const current = active.versions.find(
      ({ percentage }) => percentage === 100
    );
    if (
      !current ||
      active.versions.length > 2 ||
      active.versions.some(
        ({ percentage }) => percentage !== 100 && percentage !== 0
      )
    ) {
      throw new Error(`Unexpected traffic distribution for ${script}.`);
    }
    return {
      current: current.version_id,
      id: active.id,
      previous: active.versions.find(({ percentage }) => percentage === 0)
        ?.version_id,
    };
  };

  const getVersion = async (script: string, id: string) =>
    versionSchema.parse(await cloudflare(`scripts/${script}/versions/${id}`));

  const readRouterManifest = async (service: string) => {
    const active = await getDeployment(service);
    if (!active) {
      throw new Error("The public web router has no active version.");
    }
    const { resources } = await getVersion(service, active.current);
    const manifest = resources.bindings.find(
      ({ name }) => name === "QUIETER_WEB_DEPLOYMENT"
    )?.text;
    return deploymentManifestSchema.parse(
      JSON.parse(z.string().parse(manifest))
    );
  };

  const readLegacyManifest = async () => {
    const [domain] = z
      .array(
        z.object({
          hostname: z.literal("quieter.email"),
          service: z.string().regex(/^[\w-]+$/u),
        })
      )
      .length(1)
      .parse(await cloudflare("domains?hostname=quieter.email"));
    if (domain === undefined) {
      throw new Error("The public web router domain is missing.");
    }
    return await readRouterManifest(domain.service);
  };

  return {
    cloudflare,
    getDeployment,
    getVersion,
    readLegacyManifest,
    readRouterManifest,
  };
};
