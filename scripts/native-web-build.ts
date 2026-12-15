import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

export const worker = "quieter-production-web-app";

export const readNativeWebBuild = async (buildId: string) => {
  const output = path.resolve("apps/web/.cloudflare/output/v1/workers/default");
  const config = z
    .object({
      compatibilityDate: z.iso.date(),
      compatibilityFlags: z.array(z.string()),
      manifest: z.object({ mainModule: z.string().regex(/^[\w.-]+\.js$/u) }),
      name: z.literal(worker),
    })
    .parse(
      JSON.parse(
        await readFile(path.join(output, "worker.config.json"), "utf-8")
      )
    );
  const marker = await readFile(
    `${output}/assets/assets/build-id.txt`,
    "utf-8"
  );
  if (marker.trim() !== buildId) {
    throw new Error("The web build output does not match the planned release.");
  }
  const main = path.join(output, "bundle", config.manifest.mainModule);
  const entry = await stat(main);
  if (!entry.isFile() || entry.size === 0) {
    throw new Error("The native web entry bundle is missing or empty.");
  }
  return { config, main, output };
};

if (import.meta.main) {
  await readNativeWebBuild(z.string().min(1).parse(process.argv[2]));
}
