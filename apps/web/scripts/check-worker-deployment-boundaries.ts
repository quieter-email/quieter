import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

const serverDirectory = path.resolve(
  import.meta.dirname,
  "../.cloudflare/output/v1/workers/default/bundle"
);
const serverFiles = await readdir(serverDirectory, { recursive: true });
const boundaries: {
  forbiddenMarkers?: string[];
  marker: string;
}[] = [
  {
    forbiddenMarkers: [
      "src/features/settings/components/settings-layout.tsx",
      "src/features/settings/components/settings-overview-panel.tsx",
      "src/lib/mail-open-marker.server.ts",
    ],
    marker: "src/router.tsx",
  },
  {
    forbiddenMarkers: ["createRequire(import.meta.url)"],
    marker: "src/routes/_app.lazy.tsx",
  },
  {
    marker: "packages/auth/src/session.ts",
  },
  {
    marker: "packages/auth/src/index.ts",
  },
  {
    marker: "packages/orpc/src/routers/mail.ts",
  },
];

const files = serverFiles
  .filter((file) => file.endsWith(".js"))
  .map((file) => path.join(serverDirectory, file));
const sources = new Map<string, string>(
  await Promise.all(
    files.map(async (file) => [file, await readFile(file, "utf-8")] as const)
  )
);

if (
  [...sources.values()].some((source) =>
    source.includes("src/features/home/components/home-page.tsx")
  )
) {
  throw new Error("The web Worker still includes the public landing page.");
}

for (const { forbiddenMarkers = [], marker } of boundaries) {
  const entry = [...sources].find(([, source]) => source.includes(marker))?.[0];
  if (entry === undefined) {
    throw new Error(
      `Could not find the Worker static boundary entry for ${marker}.`
    );
  }

  const reachable = new Set<string>();
  const visit = (file: string) => {
    if (reachable.has(file)) {
      return;
    }
    reachable.add(file);

    const source = sources.get(file);
    if (source === undefined) {
      return;
    }

    for (const match of source.matchAll(
      /^import\s*(?:.+?\sfrom\s*)?["'](?<specifier>.+?)["'];/gmu
    )) {
      const specifier = match.groups?.specifier;
      if (
        specifier === undefined ||
        specifier === "" ||
        !specifier.startsWith(".")
      ) {
        continue;
      }

      const dependency = path.resolve(path.dirname(file), specifier);
      if (sources.has(dependency)) {
        visit(dependency);
      }
    }
  };
  visit(entry);

  for (const forbiddenMarker of forbiddenMarkers) {
    const dependency = [...reachable].find(
      (file) => sources.get(file)?.includes(forbiddenMarker) === true
    );
    if (dependency !== undefined) {
      throw new Error(
        `${marker} eagerly loads forbidden module ${forbiddenMarker} through ${dependency}.`
      );
    }
  }

  const sizes = await Promise.all(
    [...reachable].map(async (file) => {
      const fileStats = await stat(file);
      return { bytes: fileStats.size, file };
    })
  );
  const [firstSize] = sizes;
  let largest = firstSize;
  let totalBytes = 0;
  for (const size of sizes) {
    totalBytes += size.bytes;
    if (largest === undefined || size.bytes > largest.bytes) {
      largest = size;
    }
  }

  if (largest === undefined) {
    throw new Error("Could not measure the Worker bundle.");
  }

  process.stdout.write(
    `${marker}: ${(totalBytes / 1_000_000).toFixed(2)} MB static graph, ${(
      largest.bytes / 1_000_000
    ).toFixed(2)} MB largest chunk\n`
  );
}

const workerModules = Buffer.from([...sources.values()].join("\n"));
process.stdout.write(
  `Worker JavaScript: ${(workerModules.byteLength / 1_000_000).toFixed(2)} MB, ${(gzipSync(workerModules).byteLength / 1_000_000).toFixed(2)} MB gzip\n`
);
