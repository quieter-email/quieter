import { configureServerEnv } from "@quieter/env/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import {
  assertDatabaseConfigured,
  withDatabaseRequestLifetime,
  withRequestDatabaseClient,
} from "./client.ts";

const resources = vi.hoisted<{ AppDatabaseV2: unknown }>(() => ({
  AppDatabaseV2: undefined,
}));
vi.mock(import("sst/resource"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    Resource: new Proxy(actual.Resource, {
      get(target, property): unknown {
        return property === "AppDatabaseV2"
          ? resources.AppDatabaseV2
          : Reflect.get(target, property);
      },
    }),
  };
});

describe("local database consumption boundary", () => {
  beforeEach(() => {
    vi.stubGlobal("__QUIETER_LOCAL_DEVELOPMENT__", true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resources.AppDatabaseV2 = undefined;
    configureServerEnv({
      DATABASE_URL: "postgresql://postgres@127.0.0.1/quieter",
      QUIETER_DEPLOYMENT_ENV: "production",
      QUIETER_LOCAL_PLANETSCALE_HOST: undefined,
    });
  });

  test("keeps a cancelled request alive until its cleanup finishes", async () => {
    configureServerEnv({
      DATABASE_URL: "postgresql://postgres@127.0.0.1/quieter",
    });
    const cleanup = Promise.withResolvers<boolean>();
    const started = Promise.withResolvers<boolean>();
    const events: string[] = [];
    const tasks: Promise<void>[] = [];
    const request = withRequestDatabaseClient(
      async () =>
        await withDatabaseRequestLifetime(async () => {
          events.push("started");
          started.resolve(true);
          try {
            throw new Error("cancelled");
          } finally {
            await cleanup.promise;
            events.push("cleaned");
          }
        }),
      {
        defer: (task) => {
          events.push("registered");
          tasks.push(
            (async () => {
              await task;
              events.push("released");
            })()
          );
        },
      }
    );
    await started.promise;
    expect(events).toStrictEqual(["registered", "started"]);
    cleanup.resolve(true);
    await expect(request).rejects.toThrow("cancelled");
    await Promise.all(tasks);
    expect(events).toStrictEqual([
      "registered",
      "started",
      "cleaned",
      "released",
    ]);
  });

  test("guards local Node callers outside the development runtime", () => {
    vi.stubGlobal("__QUIETER_LOCAL_DEVELOPMENT__", false);
    configureServerEnv({
      DATABASE_URL: "postgresql://user@database.invalid/quieter",
      QUIETER_DEPLOYMENT_ENV: "local",
    });
    expect(assertDatabaseConfigured).toThrow("must target loopback");
  });

  test("rejects remote URLs during development with production deployment settings", () => {
    configureServerEnv({
      DATABASE_URL: "postgresql://user@database.invalid/quieter",
      QUIETER_DEPLOYMENT_ENV: "production",
    });
    expect(assertDatabaseConfigured).toThrow("must target loopback");
  });

  test("rejects linked URLs before a client can be created", () => {
    resources.AppDatabaseV2 = {
      connectionString: "postgresql://user@database.invalid/quieter",
    };
    expect(assertDatabaseConfigured).toThrow("must target loopback");
  });

  test("preserves direct and linked loopback URLs", () => {
    const url = "postgresql://postgres@127.0.0.1/quieter";
    configureServerEnv({ DATABASE_URL: url });
    expect(assertDatabaseConfigured).not.toThrow();
    resources.AppDatabaseV2 = { connectionString: url };
    expect(assertDatabaseConfigured).not.toThrow();
  });

  test("preserves the allowlisted development database without runtime migration credentials", () => {
    configureServerEnv({
      DATABASE_MIGRATION_URL: undefined,
      DATABASE_URL:
        "postgresql://app@test.pg.psdb.cloud:6432/quieter_dev?sslmode=verify-full",
      QUIETER_LOCAL_PLANETSCALE_HOST: "test.pg.psdb.cloud",
    });
    expect(assertDatabaseConfigured).not.toThrow();
    resources.AppDatabaseV2 = {
      connectionString:
        "postgresql://app@test.pg.psdb.cloud:6432/quieter?sslmode=verify-full",
    };
    expect(assertDatabaseConfigured).toThrow("must target loopback");
  });
});
