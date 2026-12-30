import { db } from "@quieter/database/client";
import { organization } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { sql } from "drizzle-orm";

export const checkDeploymentDatabase = async () => {
  await db.transaction(
    async (transaction) => {
      await transaction.execute(sql`set local statement_timeout = '2s'`);
      const [target] = await transaction.execute<{ name: string }>(
        sql`select current_database() as name, (select ${organization.id} from ${organization} limit 1)`
      );
      if (
        serverEnv.QUIETER_DEPLOYMENT_ENV === "production" &&
        (!target?.name ||
          target.name !==
            (serverEnv.QUIETER_SELF_HOSTED === true
              ? serverEnv.QUIETER_SELF_HOST_DATABASE_NAME
              : "quieter"))
      ) {
        throw new Error("Unexpected production database.");
      }
    },
    { accessMode: "read only" }
  );
};
