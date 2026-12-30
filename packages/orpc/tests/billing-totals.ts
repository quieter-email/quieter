import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const migrations = path.join(import.meta.dirname, "../../database/drizzle");

/** Creates the usage totals with the triggers that keep them in step. */
export const getBillingTotalsMigration = () => {
  const name = readdirSync(migrations).find((entry) =>
    entry.endsWith("_bent_diamondback")
  );
  if (name === undefined) {
    throw new Error("The billing totals migration is missing.");
  }
  return readFileSync(path.join(migrations, name, "migration.sql"), "utf-8");
};
