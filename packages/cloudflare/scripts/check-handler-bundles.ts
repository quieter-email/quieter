import { rm } from "node:fs/promises";
import path from "node:path";

import { rolldown } from "rolldown";

const packageRoot = path.resolve(import.meta.dirname, "..");
const outputDirectory = path.join(packageRoot, ".bundle-check");
const entrypoints = [
  path.join(packageRoot, "src", "mail-dispatch-worker.ts"),
  path.join(packageRoot, "src", "mail-update-worker.ts"),
  path.join(packageRoot, "src", "gmail-processing-worker.ts"),
  path.join(packageRoot, "src", "gmail-maintenance-worker.ts"),
  path.join(packageRoot, "src", "self-host-gmail-worker.ts"),
  path.join(packageRoot, "src", "mail-maintenance-worker.ts"),
  path.join(packageRoot, "src", "worker.ts"),
  path.join(packageRoot, "src", "web-router.ts"),
  path.join(packageRoot, "src", "mail-api-worker.ts"),
  path.join(packageRoot, "src", "mcp-worker.ts"),
];

/**
 * Cloudflare refuses a worker that takes too long to start, and only says so
 * during a deploy. About 11 MB was too much.
 */
const maxStartupBytes = 8_000_000;

await rm(outputDirectory, { force: true, recursive: true });
try {
  const bundle = await rolldown({
    external: [
      "cloudflare:sockets",
      "cloudflare:workers",
      "sst",
      "sst/resource",
    ],
    input: entrypoints,
    // Workers use nodejs_compat; match the AWS handler check target so Node builtins resolve.
    platform: "node",
  });
  try {
    const { output } = await bundle.write({
      dir: outputDirectory,
      format: "esm",
      sourcemap: false,
    });
    const chunks = new Map(
      output.flatMap((file) =>
        file.type === "chunk" ? [[file.fileName, file] as const] : []
      )
    );
    for (const entry of chunks.values()) {
      if (!entry.isEntry) {
        continue;
      }
      const loaded = new Set([entry.fileName]);
      let bytes = 0;
      for (const name of loaded) {
        const chunk = chunks.get(name);
        bytes += Buffer.byteLength(chunk?.code ?? "");
        for (const imported of chunk?.imports ?? []) {
          loaded.add(imported);
        }
      }
      if (bytes > maxStartupBytes) {
        throw new Error(
          `${entry.name} loads ${(bytes / 1_000_000).toFixed(1)} MB at startup. Import code with import() where it is used.`
        );
      }
    }
  } finally {
    await bundle.close();
  }
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`
  );
  await rm(outputDirectory, { force: true, recursive: true });
  throw new Error("Cloudflare worker bundle check failed.", { cause: error });
}
await rm(outputDirectory, { force: true, recursive: true });

process.stdout.write(
  `Bundled ${entrypoints.length} Cloudflare workers successfully.\n`
);
