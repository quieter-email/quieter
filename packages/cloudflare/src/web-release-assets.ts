import { DEPLOYMENT_ASSET_PREFIX } from "@quieter/env/deployment";
import { z } from "zod";

import {
  maxReleaseBytes,
  releaseArchiveKey,
  releaseAssetType,
  releaseIndexBytes,
} from "./web-release-archive";

const assetRange = z.object({
  length: z.number().int().positive(),
  offset: z.number().int().min(releaseIndexBytes),
});

export const fetchWebReleaseAsset = async (
  bucket: R2Bucket,
  buildId: string,
  pathname: string,
  method: string
): Promise<Response | null> => {
  const prefix = `${DEPLOYMENT_ASSET_PREFIX}${buildId}/assets/`;
  if (
    (method !== "GET" && method !== "HEAD") ||
    !/^[\w.-]{1,128}$/u.test(buildId) ||
    !pathname.startsWith(prefix)
  ) {
    return null;
  }
  const name = pathname.slice(prefix.length);
  const type = releaseAssetType(name);
  if (!type) {
    return null;
  }
  const key = releaseArchiveKey(buildId);
  const index = await bucket.get(key, {
    range: { length: releaseIndexBytes, offset: 0 },
  });
  if (!index || index.size > maxReleaseBytes) {
    return null;
  }
  const entries = await index.json<Record<string, unknown>>();
  const range = assetRange.safeParse(entries[name]);
  if (!range.success || range.data.offset + range.data.length > index.size) {
    return null;
  }
  const headers = {
    "cache-control": "public, max-age=31536000, immutable",
    "content-length": String(range.data.length),
    "content-type": type,
    "x-content-type-options": "nosniff",
  };
  if (method === "HEAD") {
    return new Response(null, { headers });
  }
  const asset = await bucket.get(key, {
    onlyIf: { etagMatches: index.etag },
    range: range.data,
  });
  return asset && "body" in asset
    ? new Response(asset.body, { headers })
    : null;
};
