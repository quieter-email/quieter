import { fileURLToPath } from "node:url";

import { createSelfHostDeployment } from "@quieter/env/self-host";
import postgres from "postgres";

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
} else if (process.argv[2] === "enable-dispatch") {
  const config = createSelfHostDeployment();
  if (!config.managed || config.action !== "deploy") {
    throw new Error("Mail dispatch requires a managed deployment.");
  }
  const sql = postgres(await checkSelfHostDatabase(), {
    connect_timeout: 10,
    max: 1,
  });
  try {
    await sql.begin(async (tx) => {
      const [legacy] = await tx`
        select exists (select from pg_replication_slots where database = current_database()
          and starts_with(slot_name, 'quieter_mail_dispatch')) as active`;
      if (legacy?.active !== false) {
        throw new Error("Retire the old mail relay before enabling dispatch.");
      }
      await tx`insert into "mailDispatchSettings" (key,enabled)
        values ('mail-dispatch-v1',true)
        on conflict (key) do update set enabled = true
        where not "mailDispatchSettings".enabled`;
    });
  } finally {
    await sql.end();
  }
} else {
  throw new Error("Choose check, migrate or enable-dispatch.");
}
