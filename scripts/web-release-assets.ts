import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import {
  maxReleaseBytes,
  releaseArchiveKey,
  releaseAssetType,
  releaseIndexBytes,
} from "@quieter/cloudflare/web-release-archive";
import { DEPLOYMENT_ASSET_PREFIX } from "@quieter/env/deployment";
import { z } from "zod";

export const packageWebReleaseAssets = async (
  output: string,
  buildId: string
) => {
  if (!/^[\w-][\w.-]{0,127}$/u.test(buildId)) {
    throw new Error("Invalid web release identifier.");
  }
  const directory = path.join(
    output,
    "assets",
    DEPLOYMENT_ASSET_PREFIX,
    buildId,
    "assets"
  );
  const entries = await readdir(directory, { withFileTypes: true });
  const assets = entries
    .filter(({ name }) => !name.endsWith(".map"))
    .toSorted((a, b) => a.name.localeCompare(b.name, "en"));
  const index: Record<string, { length: number; offset: number }> = {};
  const header = Buffer.alloc(releaseIndexBytes, " ");
  const parts = [header];
  let offset = header.length;
  for (const entry of assets) {
    if (!entry.isFile() || !releaseAssetType(entry.name)) {
      throw new Error(`Unexpected file in release assets: ${entry.name}.`);
    }
    // oxlint-disable-next-line no-await-in-loop
    const content = await readFile(path.join(directory, entry.name));
    if (content.length === 0 || offset + content.length > maxReleaseBytes) {
      throw new Error("Invalid web release asset size.");
    }
    index[entry.name] = { length: content.length, offset };
    parts.push(content);
    offset += content.length;
  }
  const manifest = Buffer.from(JSON.stringify(index));
  if (assets.length === 0 || manifest.length > header.length) {
    throw new Error("The web release asset index is empty or too large.");
  }
  manifest.copy(header);
  return { body: Buffer.concat(parts), key: releaseArchiveKey(buildId) };
};

export const archiveWebReleaseAssets = async (
  output: string,
  buildId: string,
  bucket: string,
  env: { CLOUDFLARE_API_TOKEN: string; CLOUDFLARE_DEFAULT_ACCOUNT_ID: string }
) => {
  const { key, body } = await packageWebReleaseAssets(output, buildId);
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_DEFAULT_ACCOUNT_ID}/r2/buckets/${bucket}/objects/${key}`;
  const headers = {
    authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
    "content-type": "application/octet-stream",
  };
  const current = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (current.status === 200) {
    if (!body.equals(new Uint8Array(await current.arrayBuffer()))) {
      throw new Error(
        "This build already has a different asset archive. Start a new release."
      );
    }
    return;
  }
  if (current.status !== 404) {
    throw new Error(
      `Cannot check the web asset archive (HTTP ${current.status}).`
    );
  }
  const upload = await fetch(url, {
    body,
    headers,
    method: "PUT",
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  if (!upload.ok) {
    throw new Error(
      `Cannot publish the web asset archive (HTTP ${upload.status}).`
    );
  }
  z.object({
    result: z.object({
      key: z.literal(key),
      size: z.union([z.literal(String(body.length)), z.literal(body.length)]),
    }),
    success: z.literal(true),
  }).parse(await upload.json());
};
