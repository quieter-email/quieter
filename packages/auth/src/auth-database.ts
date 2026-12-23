import type { DBTransactionAdapter } from "@better-auth/core/db/adapter";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import { tables } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import type { BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { z } from "zod";

import { hasDeploymentAccess } from "./deployment-access";

const storedSessionSchema = z.object({ userId: z.string() });

const guardSessions = <Adapter extends Pick<DBTransactionAdapter, "findOne">>(
  adapter: Adapter,
  database: DatabaseExecutor
): Adapter => ({
  ...adapter,
  findOne: async <Row>(input: Parameters<Adapter["findOne"]>[0]) => {
    const row = await adapter.findOne<Row>(input);
    if (input.model !== "session" || row === null) {
      return row;
    }
    const stored = storedSessionSchema.safeParse(row);
    return stored.success &&
      (await hasDeploymentAccess(stored.data.userId, database))
      ? row
      : null;
  },
});

/**
 * Every Better Auth instance reads sessions through this adapter, so a stored
 * session stops working everywhere once its account loses access.
 */
export const createAuthDatabase = (database: DatabaseExecutor = db) => {
  const createAdapter = drizzleAdapter(database, {
    provider: "pg",
    schema: tables,
  });
  return (options: BetterAuthOptions) => {
    if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging") {
      return createAdapter(options);
    }
    const adapter = guardSessions(createAdapter(options), database);
    return {
      ...adapter,
      transaction: async <Result>(
        run: (transaction: DBTransactionAdapter) => Promise<Result>
      ) =>
        await adapter.transaction(
          async (transaction) => await run(guardSessions(transaction, database))
        ),
    };
  };
};
