import { execFile, execFileSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

// oxlint-disable-next-line typescript/strict-void-return -- Node promisify accepts execFile even though it also returns a ChildProcess.
const execute = promisify(execFile);

export const canRunTestPostgres = () => {
  if (process.env.CI === "true") {
    return true;
  }
  try {
    execFileSync("docker", ["info"], { stdio: "ignore", timeout: 5000 });
    return true;
  } catch {
    return false;
  }
};

export const createTestPostgres = async (
  database: "held_send_test" | "quieter_mail_api_fixture",
  schema: string
) => {
  const container = `quieter-${database}-${crypto.randomUUID()}`;
  let client: ReturnType<typeof postgres> | undefined;
  const dispose = async () => {
    try {
      await client?.end({ timeout: 1 });
    } finally {
      await execute("docker", ["rm", "--force", container]);
    }
  };
  await execute("docker", [
    "run",
    "--detach",
    "--rm",
    "--name",
    container,
    "--publish",
    "127.0.0.1::5432",
    "--env",
    "POSTGRES_HOST_AUTH_METHOD=trust",
    "--env",
    `POSTGRES_DB=${database}`,
    "postgres:17-alpine",
  ]);
  try {
    const { stdout } = await execute("docker", ["port", container, "5432/tcp"]);
    const port = /^127\.0\.0\.1:(?<port>\d+)\s*$/u.exec(stdout)?.groups?.port;
    if (port === undefined) {
      throw new Error("The test database must bind a loopback port.");
    }
    client = postgres({
      database,
      host: "127.0.0.1",
      max: 2,
      port: Number(port),
      username: "postgres",
    });
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = await execute("docker", [
        "exec",
        container,
        "pg_isready",
        "--host=127.0.0.1",
        "--username=postgres",
        `--dbname=${database}`,
      ]).catch(() => null);
      if (result !== null) {
        ready = true;
        break;
      }
      await setTimeout(50);
    }
    if (!ready) {
      throw new Error("The disposable test database did not start.");
    }
    await client.unsafe(schema);
    return {
      client,
      database: drizzle({ client }),
      dispose,
      url: `postgresql://postgres@127.0.0.1:${port}/${database}`,
    };
  } catch (error) {
    await dispose();
    throw error;
  }
};
