import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const migrations = path.join(import.meta.dirname, "../../database/drizzle");

const readMigration = (suffix: string) => {
  const name = readdirSync(migrations).find((entry) => entry.endsWith(suffix));
  if (name === undefined) {
    throw new Error(`The migration ${suffix} is missing.`);
  }
  return readFileSync(path.join(migrations, name, "migration.sql"), "utf-8");
};

/** Creates the usage totals with the triggers that keep them in step. */
export const getBillingTotalsMigration = () =>
  readMigration("_bent_diamondback");

/** The same for the size of the mail in each mailbox. */
export const getMailStorageMigration = () =>
  readMigration("_awesome_sharon_ventura");
