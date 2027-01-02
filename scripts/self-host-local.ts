import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { parseArgs } from "node:util";

import {
  assertLocalSetupShell,
  isLocalSetupPort,
  readLocalSetupDatabase,
  parseEnvFile,
  serializeEnvFile,
} from "@quieter/env/local-doctor";

const file = ".env.local";
const leadImage = "quieter-local-postgres:17";
const postgresImage =
  "pgvector/pgvector:pg17@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd";
const secret = () => randomBytes(32).toString("hex");

const createLocalEnvironment = async (
  port: string,
  engine: "tin" | "postgres"
) => {
  const probe = createServer();
  try {
    probe.listen(Number(port), "127.0.0.1");
    await once(probe, "listening");
  } catch {
    throw new Error(
      `Cannot bind local port ${port}. Retry with --port and an available port.`
    );
  } finally {
    probe.close();
  }
  const values = new Map(
    Object.entries({
      BETTER_AUTH_SECRET: secret(),
      BETTER_AUTH_URL: "http://localhost:3000",
      CONNECTOR_TOKEN_ENCRYPTION_KEY: secret(),
      DATABASE_URL: `postgresql://postgres:${secret()}@127.0.0.1:${port}/quieter_dev`,
      GMAIL_TOKEN_ENCRYPTION_KEY: secret(),
      GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT: secret(),
      POLAR_SANDBOX: "true",
      QUIETER_AUTH_MAIL_MODE: "console",
      QUIETER_AUTH_MAIL_SENDER: "auth@localhost.test",
      QUIETER_DEPLOYMENT_ENV: "local",
      QUIETER_GMAIL_AI_AUTOMATION_ENABLED: "false",
      QUIETER_LOCAL_BILLING_BYPASS: "true",
      QUIETER_LOCAL_DATABASE_ID: randomBytes(16).toString("hex"),
      QUIETER_LOCAL_GMAIL_WATCH_OWNER: "production",
      QUIETER_LOCAL_PROVIDER_MODE: "observe",
      QUIETER_SEARCH_ENGINE: engine,
      VITE_QUIETER_LOCAL_TELEMETRY: "false",
    })
  );
  await writeFile(file, serializeEnvFile(values), { flag: "wx", mode: 0o600 });
};

const docker = (...args: string[]) =>
  execFileSync("docker", args, {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

const main = async () => {
  const {
    values: { database: selected, stop, port, help },
  } = parseArgs({
    options: {
      database: { type: "string" },
      help: { default: false, type: "boolean" },
      port: { type: "string" },
      stop: { default: false, type: "boolean" },
    },
  });
  if (help) {
    process.stdout.write(
      "vp run self-host:local [--port 55432] [--database planetscale|postgres]  Choose port and database on first use. The default uses Lead for TIN.\nvp run self-host:local --stop          Stop PostgreSQL and keep the data.\n"
    );
    return;
  }
  if (port !== undefined && (!isLocalSetupPort(port) || stop)) {
    throw new Error(
      "Choose a local database port between 1024 and 65535 during setup. Port 6432 is reserved for pooled connections."
    );
  }
  if (
    selected !== undefined &&
    (stop || (selected !== "planetscale" && selected !== "postgres"))
  ) {
    throw new Error(
      "Choose --database planetscale or --database postgres during setup."
    );
  }
  const requested = selected === "postgres" ? "postgres" : "tin";
  if (!stop) {
    assertLocalSetupShell();
  }
  const endpoint = docker(
    "context",
    "inspect",
    "--format",
    "{{.Endpoints.docker.Host}}"
  );
  if (!/^(?:unix|npipe):\/\//u.test(endpoint)) {
    throw new Error(
      "Select a local Docker socket before using self-host:local."
    );
  }
  if (!existsSync(file)) {
    if (stop) {
      throw new Error("No local setup found in .env.local.");
    }
    await createLocalEnvironment(port ?? "55432", requested);
  }
  const values = parseEnvFile(file);
  const id = values.get("QUIETER_LOCAL_DATABASE_ID");
  if (!id || !/^[a-f0-9]{32}$/u.test(id)) {
    throw new Error(
      "Existing .env.local belongs to another setup. Use a clean checkout. No files were changed."
    );
  }
  const name = `quieter-local-${id}`;
  const label = `quieter.local.database=${id}`;
  const container = docker(
    "ps",
    "-aq",
    "--no-trunc",
    "--filter",
    `label=${label}`,
    "--filter",
    `name=^/${name}$`
  );
  if (stop) {
    if (!container) {
      throw new Error("The database container for this checkout is missing.");
    }
    docker("stop", container);
    process.stdout.write(
      `Stopped ${name}. The local configuration and database are retained.\n`
    );
    return;
  }

  const { database, connection } = readLocalSetupDatabase(file, port);
  const engine = values.get("QUIETER_SEARCH_ENGINE") ?? "tin";
  if (
    (selected !== undefined && requested !== engine) ||
    (engine !== "tin" && engine !== "postgres")
  ) {
    throw new Error(
      "Use the original search engine. Start a clean checkout to try a different database."
    );
  }
  const image = engine === "postgres" ? postgresImage : leadImage;
  const binding = `127.0.0.1:${connection.port}`;
  if (container) {
    docker("start", container);
  } else {
    if (engine === "tin") {
      process.stdout.write("Building the local PostgreSQL test image.\n");
      execFileSync(
        "docker",
        [
          "build",
          "-f",
          "infra/docker/semantic-search-postgres.Dockerfile",
          "-t",
          image,
          "infra/docker",
        ],
        { stdio: "inherit" }
      );
    }
    execFileSync(
      "docker",
      [
        "run",
        "--detach",
        "--name",
        name,
        "--label",
        label,
        "--publish",
        `${binding}:5432`,
        "--env",
        "POSTGRES_DB=quieter_dev",
        "--env",
        "POSTGRES_PASSWORD",
        image,
      ],
      { env: { ...process.env, POSTGRES_PASSWORD: connection.password } }
    );
  }
  if (docker("port", name, "5432/tcp") !== binding) {
    throw new Error(
      "The running container does not match the local database port."
    );
  }
  process.stdout.write(`Waiting for ${name} on ${binding}.\n`);
  docker(
    "exec",
    name,
    "timeout",
    "60",
    "sh",
    "-ec",
    "until pg_isready -q -h 127.0.0.1 -U postgres -d quieter_dev; do sleep 1; done"
  );
  for (const task of ["env:doctor", "db:migrate"]) {
    execFileSync("vp", ["run", task], {
      env: {
        ...process.env,
        DATABASE_MIGRATION_URL: database,
        DATABASE_URL: database,
        QUIETER_ALLOW_REMOTE_MIGRATIONS: "",
        QUIETER_DEPLOYMENT_ENV: "local",
        QUIETER_SEARCH_ENGINE: engine,
      },
      stdio: "inherit",
    });
  }
  process.stdout.write(
    "Local database ready. Run vp run dev and open http://localhost:3000. Stop the database with vp run self-host:local --stop.\n"
  );
};

try {
  await main();
} catch (error) {
  const message =
    error instanceof Error ? error.message : "Local setup failed.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
