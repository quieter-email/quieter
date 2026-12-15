import {
  managedMailAttachment,
  managedMailMessage,
} from "@quieter/database/schema";
import { eq, inArray, isNull, or } from "drizzle-orm";

export const managedAllMailCondition = inArray(
  managedMailMessage.mailboxState,
  ["active", "done"]
);

export const managedVisibleAttachment = or(
  eq(managedMailAttachment.inline, false),
  isNull(managedMailAttachment.contentId),
  eq(managedMailAttachment.contentId, "")
);
