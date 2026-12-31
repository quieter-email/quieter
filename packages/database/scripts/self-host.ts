import { parseArgs } from "node:util";

import { createSelfHostDeployment } from "@quieter/env/self-host";
import postgres from "postgres";

import { runSelfHostMigrations } from "./run-forward-migrations.ts";
import { checkSelfHostDatabase } from "./self-host-target.ts";
import {
  assertUpgradeReady,
  formatUpgradeReport,
  inspectSelfHostUpgradeReadiness,
} from "./self-host-upgrade.ts";

const command = process.argv.at(2);
const { values } = parseArgs({
  allowPositionals: false,
  args: process.argv.slice(3),
  options: {
    apply: { default: false, type: "boolean" },
    json: { default: false, type: "boolean" },
  },
});

const format = values.json ? "json" : "text";
const allowContract = createSelfHostDeployment().reviewedContract;

if (values.apply && command !== "upgrade") {
  throw new Error("Use --apply only with the upgrade command.");
}
if (command === "enable-dispatch" && (values.apply || values.json)) {
  throw new Error("enable-dispatch does not accept upgrade flags.");
}

const inspectTarget = async () => {
  const config = createSelfHostDeployment();
  const migrationUrl = await checkSelfHostDatabase();
  const sql = postgres(migrationUrl, { connect_timeout: 10, max: 1 });
  try {
    return await inspectSelfHostUpgradeReadiness(sql, {
      allowContract,
      engine: config.searchEngine,
    });
  } finally {
    await sql.end();
  }
};

if (command === "check" || (command === "upgrade" && !values.apply)) {
  const report = await inspectTarget();
  process.stdout.write(formatUpgradeReport(report, format));
  assertUpgradeReady(report);
} else if (command === "migrate" || (command === "upgrade" && values.apply)) {
  const result = await runSelfHostMigrations({
    quietStdout: values.json,
  });
  await checkSelfHostDatabase();
  if (format === "json") {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Before:\n${formatUpgradeReport(result.before, "text")}After:\n${formatUpgradeReport(result.after, "text")}`
    );
  }
} else if (command === "enable-dispatch") {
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
  throw new Error("Choose check, upgrade, migrate or enable-dispatch.");
}
