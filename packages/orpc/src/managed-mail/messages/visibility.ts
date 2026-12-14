import { managedMailMessage } from "@quieter/database/schema";
import { inArray } from "drizzle-orm";

export const managedAllMailCondition = inArray(
  managedMailMessage.mailboxState,
  ["active", "done"]
);
