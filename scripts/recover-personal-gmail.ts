import { configureServerEnv } from "@quieter/env/server";
import { runnerImport } from "vite";

import {
  assertMigrationExecutionAllowed,
  getMigrationDatabaseUrl,
} from "../packages/database/scripts/database-url.ts";

try {
  const url = getMigrationDatabaseUrl();
  const target = assertMigrationExecutionAllowed(url);
  if (
    target === "staging" ||
    (target === "production" &&
      (process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
        process.env.GITHUB_WORKFLOW_REF !==
          "quieter-email/quieter/.github/workflows/personal-gmail-recovery.yml@refs/heads/main"))
  ) {
    throw new Error("Unapproved recovery target.");
  }
  configureServerEnv({ DATABASE_URL: url });
  await runnerImport("./packages/orpc/src/personal-gmail/recover.ts", {
    configFile: false,
    envDir: false,
  });
} catch {
  // Avoid printing driver errors containing query parameters or connection details.
  process.stderr.write(
    "Recovery could not complete. Inspect the current state and review pending operations.\n"
  );
  process.exitCode = 1;
}
