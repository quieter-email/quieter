import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createDeploymentVerificationEnv } from "@quieter/env/deployment";
import { z } from "zod";

import { COMPATIBILITY_DATE } from "../src/compatibility-date.ts";

const [operation, output, revision, digest] = process.argv.slice(2);
if (!output || (operation !== "build" && operation !== "deploy")) {
  throw new Error(
    "Specify build <file.mjs> or deploy <file.mjs> <commit> <sha256>."
  );
}
const build = operation === "build";
const cwd = path.resolve(import.meta.dirname, "..");
const id = z
  .string()
  .regex(/^[a-f0-9]{40}$/u)
  .parse(
    build
      ? execFileSync("git", ["rev-parse", "HEAD"], {
          cwd,
          encoding: "utf-8",
        }).trim()
      : revision
  );
const name = `quieter-personal-gmail-${id}`;
const directory = await mkdtemp(path.join(tmpdir(), "quieter-candidate-"));
const config = path.join(directory, "wrangler.json");
const fingerprint = (bundle: Uint8Array) =>
  createHash("sha256").update(bundle).digest("hex");

try {
  const buildDir = path.join(directory, "dist");
  const bundle = build
    ? path.join(buildDir, "candidate-worker.js")
    : path.join(directory, "worker.mjs");
  const env = build ? undefined : createDeploymentVerificationEnv();
  const inspect = async (
    route: "settings" | "subdomain",
    account: string,
    token: string
  ) =>
    await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${name}/${route}`,
      {
        headers: { authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      }
    );
  if (env) {
    if (
      env.QUIETER_BUILD_ID !== id ||
      !digest ||
      !/^[a-f0-9]{64}$/u.test(digest)
    ) {
      throw new Error(
        "Approve an exact commit and bundle digest before deploying."
      );
    }
    const source = await readFile(output);
    if (fingerprint(source) !== digest) {
      throw new Error("Candidate bundle does not match the reviewed digest.");
    }
    await writeFile(bundle, source);
    const response = await inspect(
      "settings",
      env.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
      env.CLOUDFLARE_API_TOKEN
    );
    if (response.status !== 404) {
      throw new Error(
        "Cannot confirm this Worker name is unused. Refusing to replace a candidate."
      );
    }
  }
  await writeFile(
    config,
    JSON.stringify({
      account_id: env?.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
      compatibility_date: COMPATIBILITY_DATE,
      define: build
        ? { __QUIETER_CANDIDATE_BUILD_ID__: JSON.stringify(id) }
        : undefined,
      main: build
        ? path.resolve(cwd, "../orpc/src/personal-gmail/candidate-worker.ts")
        : bundle,
      name,
      observability: { enabled: false },
      preview_urls: false,
      upload_source_maps: false,
      workers_dev: false,
    })
  );
  execFileSync(
    "vp",
    [
      "exec",
      "wrangler",
      "deploy",
      "--config",
      config,
      "--no-autoconfig",
      ...(build
        ? ["--dry-run", "--minify", "--outdir", buildDir]
        : ["--no-bundle", "--strict"]),
    ],
    { cwd, stdio: "inherit" }
  );

  if (env) {
    const response = await inspect(
      "subdomain",
      env.CLOUDFLARE_DEFAULT_ACCOUNT_ID,
      env.CLOUDFLARE_API_TOKEN
    );
    const privateWorker = z.object({
      result: z.object({
        enabled: z.literal(false),
        previews_enabled: z.literal(false),
      }),
      success: z.literal(true),
    });
    if (
      !response.ok ||
      !privateWorker.safeParse(await response.json()).success
    ) {
      throw new Error(
        "Cannot verify that the candidate is private. Do not bind it."
      );
    }
  } else {
    const source = await readFile(bundle);
    await writeFile(output, source, { flag: "wx" });
    process.stdout.write(`Candidate ${id} SHA-256 ${fingerprint(source)}\n`);
  }
} finally {
  await rm(directory, { force: true, recursive: true });
}
