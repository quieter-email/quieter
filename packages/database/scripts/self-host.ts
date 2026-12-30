import { fileURLToPath } from "node:url";

import { createSelfHostDeployment } from "@quieter/env/self-host";

import { runSelfHostMigrations } from "./run-forward-migrations.ts";
import { withPostgresBaseline } from "./search-database.ts";
import { checkSelfHostDatabase } from "./self-host-target.ts";

if (process.argv[2] === "check") {
  if (createSelfHostDeployment().database === "postgres") {
    await withPostgresBaseline(
      fileURLToPath(new URL("../drizzle", import.meta.url))
    );
  }
  await checkSelfHostDatabase();
} else if (process.argv[2] === "migrate") {
  await runSelfHostMigrations();
} else {
  throw new Error("Choose check or migrate.");
}
