import { runSelfHostMigrations } from "./run-forward-migrations.ts";
import { checkSelfHostDatabase } from "./self-host-target.ts";

if (process.argv[2] === "check") {
  await checkSelfHostDatabase();
} else if (process.argv[2] === "migrate") {
  await runSelfHostMigrations();
} else {
  throw new Error("Choose check or migrate.");
}
