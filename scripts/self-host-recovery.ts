import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  closeSync,
  createReadStream,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

import {
  operatorDomain,
  requiredSelfHostSecrets,
  SELF_HOST_DATABASES,
} from "@quieter/env/self-host";
import { selfHostSecretNames } from "@quieter/env/sst-secrets";
import { z } from "zod";

import { inspectEngineMigrations } from "../packages/database/scripts/search-database.ts";

const installation = z.strictObject({
  authMail: z.boolean().default(false),
  build: z.string().regex(/^[a-f0-9]{40}$/u),
  database: z.enum(SELF_HOST_DATABASES),
  domain: operatorDomain,
  imap: z.boolean().default(false),
  profile: z.enum(["web", "gmail", "gmail-live", "managed", "business"]),
  stage: z.string().regex(/^operator-[1-9]\d{0,17}$/u),
  version: z.literal(1),
});
type Installation = z.infer<typeof installation>;

const digest = async (file: string) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) {
    if (Buffer.isBuffer(chunk)) {
      hash.update(chunk);
    }
  }
  return hash.digest("hex");
};

const assertRegularFiles = (directory: string) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      assertRegularFiles(path.join(directory, entry.name));
    } else if (
      !entry.isFile() ||
      lstatSync(path.join(directory, entry.name)).nlink !== 1
    ) {
      throw new Error(
        "Export regular files only. Links and devices are not allowed."
      );
    }
  }
};

const inspect = (root: string) => {
  assertRegularFiles(root);
  const required = (name: string) => {
    const file = path.join(root, name);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat?.isFile() !== true || !stat.size) {
      throw new Error(`Missing or empty recovery file: ${name}.`);
    }
    return file;
  };
  const config = installation.parse(
    JSON.parse(readFileSync(required("installation.json"), "utf-8"))
  );
  const { profile, stage } = config;
  const managed = profile === "managed" || profile === "business";
  const gmail =
    profile === "gmail" || profile === "gmail-live" || profile === "business";
  const files = [
    "installation.json",
    "database.dump",
    "secrets.env",
    "sst-state",
  ];
  required("database.dump");
  for (const key of ["app", "passphrase"]) {
    required(`sst-state/${key}/quieter-self-host/${stage}`);
  }
  const [header, ...lines] = readFileSync(required("secrets.env"), "utf-8")
    .trim()
    .split(/\r?\n/u);
  if (header !== `# quieter-self-host/${stage}`) {
    throw new Error("SST export belongs to another installation.");
  }
  const names = new Map<string, string>();
  for (const line of lines) {
    const index = line.indexOf("=");
    const name = line.slice(0, index);
    const value = line.slice(index + 1);
    if (!line) {
      continue;
    }
    if (index < 1 || !value || names.has(name)) {
      throw new Error(
        "Invalid SST export. Check for duplicate or missing values."
      );
    }
    names.set(name, value);
  }
  if (!/^[\w-]{43}$/u.test(names.get("BetterAuthSecret") ?? "")) {
    throw new Error("Invalid session key in SST export.");
  }
  for (const name of [
    "SelfHostTarget",
    "SelfHostLiveTarget",
    "SelfHostManagedTarget",
    "GmailTokenEncryptionKey",
    "GmailTokenEncryptionKeyCurrent",
    "GmailLiveSyncTokenSecret",
    "MailIngestToken",
    "ImapGatewayToken",
    "ImapCredentialSecret",
  ]) {
    if (names.has(name) && !/^[a-f0-9]{64}$/u.test(names.get(name) ?? "")) {
      throw new Error(`Invalid recovery value for ${name}.`);
    }
  }
  const business = profile === "business";
  const gmailLive = profile === "gmail-live" || business;
  const secrets = requiredSelfHostSecrets({
    authMail: business || config.authMail,
    business,
    gmail,
    gmailLive,
    imap: config.imap,
    managed,
  });
  for (const key of [
    "SelfHostTarget",
    ...secrets.map((name) => selfHostSecretNames[name]),
    ...(gmail ? ["SelfHostGmail"] : []),
    ...(gmailLive ? ["SelfHostLiveTarget"] : []),
    ...(managed ? ["SelfHostManagedTarget"] : []),
    ...(config.imap
      ? ["SelfHostImapDomain", "ImapTlsCertificate", "ImapTlsPrivateKey"]
      : []),
  ]) {
    if (!names.has(key)) {
      throw new Error(`Missing SST recovery value: ${key}.`);
    }
  }
  if (
    gmail !== names.has("SelfHostGmail") ||
    managed !== names.has("SelfHostManagedTarget") ||
    business !== names.has("PolarAccessToken") ||
    gmailLive !== names.has("SelfHostLiveTarget") ||
    config.imap !== names.has("SelfHostImapDomain") ||
    (business || config.authMail) !== names.has("QuieterMailApiKey")
  ) {
    throw new Error(
      "Profile differs from exported SST keys. Check optional IMAP and authMail flags."
    );
  }
  if (managed) {
    for (const dir of ["raw-mail", "landing"]) {
      if (
        lstatSync(path.join(root, dir), {
          throwIfNoEntry: false,
        })?.isDirectory() !== true
      ) {
        throw new Error(`Export the ${dir} bucket, even when empty.`);
      }
      files.push(dir);
    }
  }
  if (readdirSync(root).some((name) => !files.includes(name))) {
    throw new Error(
      "Use a dedicated recovery directory containing only the documented exports."
    );
  }
  return config;
};

const run = (
  binary: string,
  args: string[],
  label: string,
  input?: number,
  output?: number
) => {
  const result = spawnSync(binary, args, {
    encoding: "utf-8",
    stdio: [input ?? "ignore", output ?? "pipe", "pipe"],
  });
  if (result.status !== 0) {
    throw new Error(
      `${label} failed. Output suppressed to protect private data.`
    );
  }
  return result.stdout?.trim();
};

const rawReferences = `
  select json_build_array(provider,bucket,key,bytes) from (
    select coalesce("rawObjectProvider",'s3') as provider, coalesce("rawObjectBucket","s3Bucket") as bucket, coalesce("rawObjectKey","s3Key") as key, "rawSizeBytes" as bytes from "managedMailMessage"
    union all select "rawObjectProvider","rawObjectBucket","rawObjectKey","rawSizeBytes" from "organizationApiMailMessage"
    union all select "rawObjectProvider","rawObjectBucket","rawObjectKey",null from "organizationMailSendIdempotency" where status in ('prepared','submitting','accepted','unknown')
    union all select "rawObjectProvider","rawObjectBucket","rawObjectKey",null from "scheduledMailSend" where "payloadRetiredAt" is null
  ) objects where key is not null`;

const checkMail = async (psql: string[], root: string, stage: string) => {
  const child = spawn("docker", [...psql, rawReferences], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const done = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  let count = 0;
  try {
    for await (const line of lines) {
      const [provider, bucket, key, bytes] = z
        .tuple([
          z.enum(["s3", "r2"]),
          z.string(),
          z.string().min(1),
          z.number().int().nonnegative().nullable(),
        ])
        .parse(JSON.parse(line));
      if (
        key.split("/").some((part) => !part || part === ".." || part === ".") ||
        (provider === "r2" && bucket !== `${stage}-raw-mail`)
      ) {
        throw new Error("Unexpected raw mail location.");
      }
      const file = path.join(
        root,
        provider === "r2" ? "raw-mail" : "landing",
        key
      );
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (
        stat?.isFile() !== true ||
        !stat.size ||
        (bytes !== null && stat.size !== bytes)
      ) {
        throw new Error(
          "A referenced mail object is missing, empty or the wrong size."
        );
      }
      count += 1;
    }
    const result = await done;
    const status: unknown = result[0];
    if (status !== 0) {
      throw new Error("Could not verify recovered mail references.");
    }
  } finally {
    child.kill();
  }
  return count;
};

// Keep each dump ID in order and comment out only the administrator-owned
// extension entries. A schema exclusion alone still replays CREATE SCHEMA tin.
const restoreList = (archive: string, method: "tin" | "gin") => {
  const expected = new Set([
    "vector",
    "pg_trgm",
    ...(method === "tin" ? ["tin"] : []),
  ]);
  const missing = new Set(expected);
  const lines = archive.split("\n").map((line) => {
    const entry = line.replace(/^\d+; \d+ \d+ /u, "").trimEnd();
    for (const name of expected) {
      if (entry === `EXTENSION - ${name}`) {
        missing.delete(name);
        return `;${line}`;
      }
      if (entry === `COMMENT - EXTENSION ${name}`) {
        return `;${line}`;
      }
    }
    if (
      method === "tin" &&
      /^(?:SCHEMA - tin|COMMENT - SCHEMA tin)(?: |$)/u.test(entry)
    ) {
      return `;${line}`;
    }
    return line;
  });
  if (missing.size) {
    throw new Error(
      "Missing required extensions in the archive. Check the original engine and export the complete database."
    );
  }
  return `${lines.join("\n")}\n`;
};

const rehearse = async (root: string, config: Installation) => {
  const image =
    config.database === "planetscale"
      ? "quieter-local-postgres:17"
      : "pgvector/pgvector:pg17@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd";
  const id = run(
    "docker",
    [
      "run",
      "--detach",
      "--rm",
      "--pull=never",
      "--network=none",
      "-e",
      `POSTGRES_PASSWORD=${randomBytes(24).toString("hex")}`,
      image,
    ],
    "Starting isolated PostgreSQL"
  );
  if (!/^[a-f0-9]{64}$/u.test(id)) {
    throw new Error("Could not identify rehearsal container.");
  }
  try {
    for (let i = 0; i < 60; i += 1) {
      if (
        spawnSync("docker", [
          "exec",
          id,
          "pg_isready",
          "-h",
          "127.0.0.1",
          "-U",
          "postgres",
        ]).status === 0
      ) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- Wait for the final PostgreSQL process.
      await delay(500);
    }
    run(
      "docker",
      ["exec", id, "createdb", "-U", "postgres", "-T", "template0", "recovery"],
      "Creating an empty rehearsal database"
    );
    const method = config.database === "planetscale" ? "tin" : "gin";
    const psql = (role: string) => [
      "exec",
      id,
      "psql",
      "-d",
      "recovery",
      "-XAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      role,
      "-c",
    ];
    run(
      "docker",
      [
        ...psql("postgres"),
        `
      create role operator_migrate login;
      create role operator_runtime login;
      revoke connect on database recovery from public;
      grant connect on database recovery to operator_migrate, operator_runtime;
      grant create on database recovery to operator_migrate;
      grant usage, create on schema public to operator_migrate;
      grant usage on schema public to operator_runtime;
      ${method === "tin" ? "create extension tin;" : ""}
      create extension vector with schema public;
      create extension pg_trgm with schema public;
    `,
      ],
      "Preparing roles and extensions"
    );
    const migration = psql("operator_migrate");
    run(
      "docker",
      [
        ...migration,
        `
      alter default privileges in schema public grant select, insert, update, delete on tables to operator_runtime;
      alter default privileges in schema public grant usage, select on sequences to operator_runtime;
    `,
      ],
      "Preparing runtime grants"
    );

    const restore = (args: string[], label: string) => {
      const dump = openSync(path.join(root, "database.dump"), "r");
      try {
        return run(
          "docker",
          ["exec", "-i", id, "pg_restore", ...args],
          label,
          dump
        );
      } finally {
        closeSync(dump);
      }
    };
    const archive = restore(["--list"], "Reading the database archive");
    const list = path.join(root, "restore.list");
    writeFileSync(list, restoreList(archive, method), {
      flag: "wx",
      mode: 0o600,
    });
    run(
      "docker",
      ["cp", list, `${id}:/tmp/restore.list`],
      "Copying the restore list"
    );
    restore(
      [
        "--exit-on-error",
        "--no-owner",
        "--no-acl",
        "--use-list=/tmp/restore.list",
        "-U",
        "operator_migrate",
        "-d",
        "recovery",
      ],
      "Restoring database as the migration role"
    );
    const verified = run(
      "docker",
      [
        ...migration,
        `select exists(select from drizzle.__drizzle_migrations)
      and exists(select from pg_namespace where nspname='${config.stage.replace("-", "_")}' and nspowner=current_user::regrole)
      and not exists(select from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p','S')
        and (relowner <> current_user::regrole or case when relkind='S' then
          not (has_sequence_privilege('operator_runtime',oid,'USAGE') and has_sequence_privilege('operator_runtime',oid,'SELECT'))
        else not (has_table_privilege('operator_runtime',oid,'SELECT') and has_table_privilege('operator_runtime',oid,'INSERT')
          and has_table_privilege('operator_runtime',oid,'UPDATE') and has_table_privilege('operator_runtime',oid,'DELETE')) end))
      and exists(select from pg_class c join pg_am a on c.relam=a.oid join pg_index i on i.indexrelid=c.oid where c.oid='public.semantic_embedding_text_idx'::regclass and i.indisvalid and a.amname='${method}')
      and exists(select from pg_extension where extname='vector')
      and exists(select from pg_extension where extname='pg_trgm')`,
      ],
      "Checking restored database"
    );
    if (verified !== "t") {
      throw new Error(
        "Restored database did not match the installation schema, role grants or search engine."
      );
    }
    const inventory = await inspectEngineMigrations(
      path.resolve(import.meta.dirname, "../packages/database/drizzle"),
      method === "tin" ? "tin" : "postgres"
    );
    const ledger = run(
      "docker",
      [
        ...migration,
        "select coalesce(name,'') || ':' || hash from drizzle.__drizzle_migrations order by name collate \"C\"",
      ],
      "Reading recovered migration history"
    ).split("\n");
    if (
      !inventory.baselineValid ||
      ledger.some((row, index) => {
        const entry = inventory.migrations.at(index);
        return (
          !entry ||
          entry.portableError !== undefined ||
          row !== `${entry.name}:${entry.hash}`
        );
      })
    ) {
      throw new Error(
        "Recovered migration history differs from this release. Check the original engine and release commit."
      );
    }
    const count = await checkMail(psql("operator_runtime"), root, config.stage);
    process.stdout.write(
      `Verified ${config.stage} at ${config.build} with ${method} search and ${count} raw mail references. No application services started.\n`
    );
  } finally {
    run(
      "docker",
      ["rm", "--force", "--volumes", id],
      "Removing disposable database"
    );
  }
};

const main = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      archive: { type: "string" },
      extract: { type: "string" },
      recipient: { type: "string" },
      sha256: { type: "string" },
      source: { type: "string" },
      stage: { type: "string" },
    },
  });
  const [action] = positionals;
  if (positionals.length !== 1 || !values.archive || !values.stage) {
    throw new Error(
      "Choose seal or rehearse with --archive and --stage. See docs/self-hosting-recovery.md."
    );
  }
  const repo = realpathSync(path.resolve(import.meta.dirname, ".."));
  for (const file of [
    values.archive,
    values.source,
    values.extract ?? tmpdir(),
  ]) {
    if (!file) {
      continue;
    }
    const absolute = path.resolve(file);
    const resolved = lstatSync(absolute, { throwIfNoEntry: false })
      ? realpathSync(absolute)
      : path.join(
          realpathSync(path.dirname(absolute)),
          path.basename(absolute)
        );
    if (resolved === repo || resolved.startsWith(repo + path.sep)) {
      throw new Error("Keep all recovery material outside the checkout.");
    }
  }
  const archive = path.resolve(values.archive);
  if (
    action === "seal" &&
    values.source &&
    values.recipient &&
    /^[A-Fa-f0-9]{40}$/u.test(values.recipient)
  ) {
    const root = realpathSync(values.source);
    const config = inspect(root);
    if (
      config.stage !== values.stage ||
      realpathSync(path.dirname(archive)).startsWith(root + path.sep) ||
      realpathSync(path.dirname(archive)) === root
    ) {
      throw new Error(
        "Confirm the stage and store the encrypted copy outside the export directory."
      );
    }
    const fd = openSync(archive, "wx", 0o600);
    try {
      run(
        "bash",
        [
          "-eo",
          "pipefail",
          "-c",
          'tar -C "$1" -cf - . | gpg --no-options --batch --trust-model always --recipient "$2" --encrypt',
          "seal",
          root,
          values.recipient,
        ],
        "Sealing backup",
        undefined,
        fd
      );
    } catch (error) {
      rmSync(archive, { force: true });
      throw error;
    } finally {
      closeSync(fd);
    }
    process.stdout.write(
      `Record this archive SHA-256 separately for ${config.stage} at ${config.build}: ${await digest(archive)}\n`
    );
    return;
  }
  if (
    action !== "rehearse" ||
    !values.sha256 ||
    (await digest(archive)) !== values.sha256
  ) {
    throw new Error(
      "Choose rehearse and supply the recorded --sha256 for this archive, or seal with --source and --recipient."
    );
  }
  const root = values.extract
    ? path.resolve(values.extract)
    : mkdtempSync(path.join(tmpdir(), "quieter-rehearsal-"));
  if (values.extract) {
    mkdirSync(root, { mode: 0o700 });
  }
  let keep = false;
  try {
    run(
      "bash",
      [
        "-eo",
        "pipefail",
        "-c",
        'gpg --no-options --batch --decrypt -- "$1" | tar -C "$2" --no-same-owner --no-same-permissions -xf -',
        "rehearse",
        archive,
        root,
      ],
      "Decrypting recovery copy"
    );
    const config = inspect(root);
    if (config.stage !== values.stage) {
      throw new Error("Recovery archive belongs to a different stage.");
    }
    await rehearse(root, config);
    keep = Boolean(values.extract);
  } finally {
    if (!keep) {
      rmSync(root, { force: true, recursive: true });
    }
  }
};

process.umask(0o077);
await main().catch((error: unknown) => {
  process.stderr.write(
    `${
      error instanceof Error &&
      !("code" in error) &&
      !(error instanceof z.ZodError) &&
      !(error instanceof SyntaxError)
        ? error.message
        : "Invalid recovery input or unavailable file. Check the recovery guide."
    }\n`
  );
  process.exitCode = 1;
});
