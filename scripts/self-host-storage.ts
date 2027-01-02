import { createSelfHostDeployment } from "@quieter/env/self-host";
import { z } from "zod";

const config = createSelfHostDeployment();
if (config.action !== "prepare-storage" || !config.managed) {
  throw new Error(
    "Choose prepare-storage with the managed or business profile."
  );
}
const { bucket } = config.managed;
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) {
  throw new Error("Supply the operator Cloudflare API token.");
}
const request = async (path: string, body?: object) => {
  const response = await fetch(`https://api.cloudflare.com/client/v4/${path}`, {
    body: body && JSON.stringify(body),
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  const result = z
    .object({ result: z.unknown(), success: z.literal(true) })
    .safeParse(await response.json());
  if (!response.ok || !result.success) {
    throw new Error(
      "Storage preparation failed. Check the Cloudflare account, token and bucket name."
    );
  }
  return result.data.result;
};
const zone = z
  .object({
    account: z.object({ id: z.literal(config.accountId) }),
    name: z.hostname(),
    status: z.literal("active"),
  })
  .parse(await request(`zones/${config.zoneId}`));
if (!config.domain.endsWith(`.${zone.name}`)) {
  throw new Error("The confirmed hostname must be in the selected zone.");
}
const endpoint = `accounts/${config.accountId}/r2/buckets`;
const { buckets } = z
  .object({ buckets: z.array(z.object({ name: z.string() })) })
  .parse(await request(`${endpoint}?name=${bucket}`));
if (buckets.some((item) => item.name === bucket)) {
  process.stdout.write(
    `Bucket ${bucket} already exists. Verify ownership and privacy before use. No changes made.\n`
  );
} else {
  z.object({ name: z.literal(bucket) }).parse(
    await request(endpoint, { name: bucket })
  );
  process.stdout.write(
    `Created private bucket ${bucket}. Configure a bucket-scoped R2 token before preview.\n`
  );
}
