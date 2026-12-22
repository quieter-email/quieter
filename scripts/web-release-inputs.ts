import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";

import { z } from "zod";

const workspaceManifest = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
  name: z.string(),
  optionalDependencies: z.record(z.string(), z.string()).optional(),
  peerDependencies: z.record(z.string(), z.string()).optional(),
});

const webConfigurationFiles = new Set([
  ".github/workflows/sst-deploy.yml",
  ".node-version",
  "infra/app.ts",
  "infra/database.ts",
  "infra/gmail.ts",
  "infra/mail-updates.ts",
  "infra/mail.ts",
  "infra/runtime.ts",
  "infra/secrets.ts",
  "infra/stage.ts",
  "infra/web-native.ts",
  "infra/web.ts",
  "package.json",
  "packages/cloudflare/scripts/write-build-wrangler.ts",
  "packages/cloudflare/src/compatibility-date.ts",
  "packages/cloudflare/src/web-release-archive.ts",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "scripts/native-web-build.ts",
  "scripts/native-web-release.ts",
  "scripts/prepared-web-build.ts",
  "scripts/web-release-assets.ts",
  "sst.config.ts",
]);

export const readWebReleaseChanges = (activeBuildId: string, head: string) => {
  const [base] = activeBuildId.split("-");
  if (base === undefined || !/^[\da-f]{40}$/u.test(base)) {
    return null;
  }
  try {
    execFileSync("git", ["cat-file", "-e", `${base}^{commit}`], {
      stdio: "ignore",
    });
  } catch {
    return null;
  }
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", base, head], {
      stdio: "ignore",
    });
  } catch (error) {
    throw new Error(
      "The release commit does not contain the live app commit.",
      {
        cause: error,
      }
    );
  }
  return execFileSync(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", base, head],
    {
      encoding: "utf-8",
    }
  )
    .split("\0")
    .filter(Boolean);
};

export const hasWebAppChanges = (changes: string[] | null) => {
  if (changes === null) {
    return true;
  }
  const workspace = new Map(
    readdirSync("packages")
      .map((name) => `packages/${name}`)
      .filter((directory) => existsSync(`${directory}/package.json`))
      .map((directory) => {
        const manifest = workspaceManifest.parse(
          JSON.parse(readFileSync(`${directory}/package.json`, "utf-8"))
        );
        return [manifest.name, { directory, manifest }] as const;
      })
  );
  const app = workspaceManifest.parse(
    JSON.parse(readFileSync("apps/web/package.json", "utf-8"))
  );
  const directories = new Set(["apps/web"]);
  const manifests = [app];
  for (const manifest of manifests) {
    const dependencies = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    };
    for (const name of Object.keys(dependencies)) {
      const dependency = workspace.get(name);
      if (dependency && !directories.has(dependency.directory)) {
        directories.add(dependency.directory);
        manifests.push(dependency.manifest);
      }
    }
  }
  return changes.some((file) => {
    if (
      /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(file) ||
      /^packages\/[^/]+\/README\.md$/iu.test(file)
    ) {
      return false;
    }
    const directory = file.split("/", 2).join("/");
    return (
      directories.has(directory) ||
      webConfigurationFiles.has(file) ||
      file.startsWith("patches/") ||
      file.startsWith(".github/actions/setup/")
    );
  });
};
