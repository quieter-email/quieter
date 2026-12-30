import { getStoredAccountPlan } from "@quieter/billing/entitlements";
import { PLAN_LIMITS } from "@quieter/billing/plans";
import type { DatabaseExecutor } from "@quieter/database/client";
import { db } from "@quieter/database/client";
import { consumeRateLimit } from "@quieter/database/rate-limit";
import { mailbox, organization } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

const DAY_MS = 86_400_000;
/** The same daily allowance as Gmail. A full mailbox downloads over several days. */
const DAILY_DOWNLOAD_KILOBYTES = 2_500_000;

/**
 * Counts what a mail app already received, also when it went past a limit.
 * Returns why the app has to wait, or null when it may continue.
 */
export const countImapDownload = async (
  mailboxId: string,
  bytes: number,
  database: DatabaseExecutor = db
) => {
  const cost = Math.max(1, Math.ceil(bytes / 1000));
  const [team] = await database
    .select({ id: organization.id, payer: organization.billingOwnerUserId })
    .from(mailbox)
    .innerJoin(organization, eq(organization.id, mailbox.organizationId))
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  const plan = team?.payer
    ? await getStoredAccountPlan(team.payer, database)
    : "free";
  // Shared by every mailbox on one bill.
  const bill = await consumeRateLimit(
    {
      cost,
      key: `imap:download:bill:${team?.payer ?? team?.id ?? mailboxId}`,
      limit: PLAN_LIMITS[plan].imapDownloadBytes / 1000,
      windowMs: 30 * DAY_MS,
    },
    database
  );
  const day = await consumeRateLimit(
    {
      cost,
      key: `imap:download:${mailboxId}`,
      limit: DAILY_DOWNLOAD_KILOBYTES,
      windowMs: DAY_MS,
    },
    database
  );
  if (!bill.allowed) {
    return "This account reached its 30-day download limit for mail apps. You can still read your mail in quieter.";
  }
  return day.allowed
    ? null
    : "This mailbox reached its daily download limit for mail apps. Try again tomorrow.";
};
