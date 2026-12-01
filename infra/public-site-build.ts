import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

export const PRODUCTION_PUBLIC_SITE_WORKER = "quieter-production-public-site";

export const readPublicSiteBuild = () => {
  const output = "apps/site/.cloudflare/output/v1/workers/default";
  const assets = path.join(output, "assets");
  const bundle = path.join(output, "bundle");
  const config = z
    .object({ manifest: z.object({ mainModule: z.string().min(1) }) })
    .parse(
      JSON.parse(readFileSync(path.join(output, "worker.config.json"), "utf-8"))
    );
  const handler = path.join(bundle, config.manifest.mainModule);
  const relative = path.relative(bundle, handler);
  if (
    relative === "" ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`)
  ) {
    throw new Error("The public site entry must be inside its Worker bundle.");
  }

  const digest = createHash("sha256");
  for (const directory of [assets, bundle]) {
    const files = readdirSync(directory, {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .toSorted();
    for (const file of files) {
      digest.update(path.relative(output, file));
      digest.update("\0");
      digest.update(createHash("sha256").update(readFileSync(file)).digest());
    }
  }
  return { assets, digest: digest.digest("hex"), handler };
};
