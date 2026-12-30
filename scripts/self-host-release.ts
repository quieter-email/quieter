import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createSelfHostDeployment,
  parseSelfHostDatabaseUrl,
  selfHostCredentials,
} from "@quieter/env/self-host";
import { selfHostSecretNames } from "@quieter/env/sst-secrets";
import { z } from "zod";

const config = createSelfHostDeployment();
const credentials = selfHostCredentials();
parseSelfHostDatabaseUrl(credentials.DATABASE_URL, config, "runtime");
const { accountId, domain, prefix, zoneId } = config;
const worker = `${prefix}-web`;
const database = `${prefix}-database`;
const account = `accounts/${accountId}`;
const target = createHash("sha256")
  .update(
    JSON.stringify([
      accountId,
      zoneId,
      domain,
      prefix,
      config.databaseHost,
      config.databaseName,
      config.runtimeUsername,
      config.migrationUsername,
    ])
  )
  .digest("hex");

const read = async (route: string) => {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/${route}`,
    {
      headers: { authorization: `Bearer ${credentials.CLOUDFLARE_API_TOKEN}` },
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    }
  );
  const result = z
    .object({
      result: z.unknown(),
      result_info: z
        .object({
          is_truncated: z.boolean().optional(),
          total_pages: z.number().optional(),
        })
        .nullish(),
      success: z.literal(true),
    })
    .safeParse(await response.json());
  if (
    !response.ok ||
    !result.success ||
    result.data.result_info?.is_truncated === true ||
    (result.data.result_info?.total_pages ?? 1) > 1
  ) {
    throw new Error(
      `Incomplete Cloudflare response for ${route}. Check the token and account.`
    );
  }
  return result.data.result;
};

const checkTargets = async () => {
  const zone = z
    .object({
      account: z.object({ id: z.literal(accountId) }),
      name: z.hostname(),
      status: z.literal("active"),
    })
    .parse(await read(`zones/${zoneId}`));
  if (!domain.endsWith(`.${zone.name}`)) {
    throw new Error("Use a subdomain of the selected active zone.");
  }
  const certificate = z
    .object({ ca: z.literal(true), id: z.literal(config.caCertificateId) })
    .safeParse(
      await read(`${account}/mtls_certificates/${config.caCertificateId}`)
    );
  if (!certificate.success) {
    throw new Error(
      "Select the database CA certificate in this Cloudflare account."
    );
  }
  const [scripts, domains, records, drives, buckets] = await Promise.all([
    read(`${account}/workers/scripts?script_name=${worker}`),
    read(`${account}/workers/domains?hostname=${domain}`),
    read(`zones/${zoneId}/dns_records?name=${domain}`),
    read(`${account}/hyperdrive/configs`),
    read(`${account}/r2/buckets?name=sst-state`),
  ]);
  const script = z
    .array(z.object({ id: z.string() }))
    .parse(scripts)
    .find((item) => item.id === worker);
  const binding = z
    .array(
      z.object({
        hostname: z.literal(domain),
        service: z.literal(worker),
        zone_id: z.literal(zoneId),
      })
    )
    .max(1)
    .parse(domains)
    .at(0);
  const existingRecords = z.array(z.unknown()).parse(records);
  const drive = z
    .array(z.object({ id: z.string(), name: z.string() }))
    .parse(drives)
    .filter((item) => item.name === database);
  const state = z
    .object({ buckets: z.array(z.object({ name: z.string() })) })
    .parse(buckets)
    .buckets.some((item) => item.name === "sst-state");
  if (
    (!script && (binding || drive.length > 0)) ||
    (!binding && existingRecords.length > 0) ||
    (script && (!state || drive.length !== 1))
  ) {
    throw new Error(
      "Worker, Hyperdrive, state or DNS ownership conflict. Inspect the installation before continuing."
    );
  }
  if (script) {
    const settings = z
      .object({
        bindings: z.array(
          z.object({
            id: z.string().optional(),
            name: z.string(),
            text: z.string().optional(),
            type: z.string(),
          })
        ),
      })
      .safeParse(await read(`${account}/workers/scripts/${worker}/settings`));
    if (
      !settings.success ||
      !settings.data.bindings.some(
        (item) =>
          item.name === "QUIETER_SELF_HOST_INSTALLATION" &&
          item.type === "plain_text" &&
          item.text === prefix
      ) ||
      !settings.data.bindings.some(
        (item) =>
          item.name === "AppDatabaseV2" &&
          item.type === "hyperdrive" &&
          item.id === drive[0]?.id
      )
    ) {
      throw new Error(
        "The existing Worker and Hyperdrive must belong to this installation."
      );
    }
  }
  if (state) {
    const hasObject = async (key: string) =>
      z
        .array(z.object({ key: z.string() }))
        .parse(
          await read(
            `${account}/r2/buckets/sst-state/objects?prefix=${encodeURIComponent(key)}`
          )
        )
        .some((object) => object.key === key);
    const stage = `quieter-self-host/${prefix}`;
    if (
      !(await hasObject(`passphrase/${stage}`)) ||
      (script && !(await hasObject(`app/${stage}`)))
    ) {
      throw new Error(
        "The existing sst-state bucket does not contain this installation. Use a dedicated account or restore its state."
      );
    }
  }
  process.stdout.write(
    `${[
      `Cloudflare account ${accountId}, zone ${zone.name} (${zoneId})`,
      `${script ? "Update" : "Create"} Worker ${worker} and Hyperdrive ${database}. Use private R2 bucket sst-state for ${prefix}.`,
      `${binding ? "Keep" : "Add"} Worker custom domain ${domain}. No other DNS changes.`,
      `PlanetScale ${config.databaseHost}/${config.databaseName}. Roles ${config.runtimeRole} (runtime) and ${config.migrationRole} (migrations).`,
      `Google sign-in redirect ${config.origin}/api/auth/callback/google`,
      "Workers, Hyperdrive, R2 storage and database usage can incur recurring charges.",
    ].join("\n")}\n`
  );
  return state;
};

const sst = (args: string[]) => {
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/sst/bin/sst.mjs",
      "secret",
      ...args,
      "--config",
      "sst.self-host.config.ts",
      "--stage",
      prefix,
    ],
    {
      encoding: "utf-8",
      env: { ...process.env, NO_COLOR: "1" },
      timeout: 90_000,
    }
  );
  if (result.status !== 0) {
    throw new Error(
      "Could not access operator SST Secrets. Output suppressed to protect credentials."
    );
  }
  return result.stdout;
};
const syncSecrets = (existing: boolean) => {
  const current = new Map<string, string>();
  if (existing) {
    const lines = sst(["list"]).trim().split(/\r?\n/u);
    if (lines.shift() !== `# quieter-self-host/${prefix}`) {
      throw new Error("Unexpected SST secret store or fallback values.");
    }
    for (const line of lines) {
      const separator = line.indexOf("=");
      current.set(line.slice(0, separator), line.slice(separator + 1));
    }
    if (
      current.get("SelfHostTarget") !== target ||
      !/^[\w-]{43}$/u.test(current.get("BetterAuthSecret") ?? "")
    ) {
      throw new Error(
        "Installation target or authentication key changed. Restore the original installation state."
      );
    }
  }
  const desired = new Map([["SelfHostTarget", target]]);
  for (const key of config.secretNames) {
    const name = selfHostSecretNames[key];
    desired.set(
      name,
      key === "BETTER_AUTH_SECRET"
        ? (current.get(name) ?? randomBytes(32).toString("base64url"))
        : credentials[key]
    );
  }
  const changes = [...desired].filter(
    ([name, value]) => current.get(name) !== value
  );
  if (changes.length === 0) {
    return;
  }
  const directory = mkdtempSync(path.join(tmpdir(), "quieter-release-"));
  try {
    const file = path.join(directory, "secrets.env");
    writeFileSync(
      file,
      changes.map(([key, value]) => `${key}='${value}'`).join("\n"),
      { mode: 0o600 }
    );
    sst(["load", file]);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

const existing = await checkTargets();
if (config.action === "deploy") {
  syncSecrets(existing);
}
