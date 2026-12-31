import type { db } from "@quieter/database/client";
import { accountDeadline } from "@quieter/database/schema";
import type { AccountDeadlineKind } from "@quieter/database/schema";
import { sql } from "drizzle-orm";

/**
 * Asks for a look at an account, now or later. An earlier date wins. Call it in
 * the transaction that creates the reason, so neither can exist alone.
 */
export const scheduleAccountDeadline = async (
  client: Pick<typeof db, "insert">,
  input: { dueAt?: Date; kind: AccountDeadlineKind; subjectId: string }
) => {
  await client
    .insert(accountDeadline)
    .values({ dueAt: new Date(), ...input })
    .onConflictDoUpdate({
      set: {
        attempts: 0,
        dueAt: sql`least(${accountDeadline.dueAt}, excluded."dueAt")`,
      },
      target: [accountDeadline.kind, accountDeadline.subjectId],
    });
};
