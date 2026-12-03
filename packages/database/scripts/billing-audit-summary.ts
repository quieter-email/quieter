import postgres from "postgres";

import {
  assertMigrationExecutionAllowed,
  getMigrationDatabaseUrl,
} from "./database-url.ts";

const databaseUrl = getMigrationDatabaseUrl();
assertMigrationExecutionAllowed(databaseUrl);
const sql = postgres(databaseUrl, {
  connect_timeout: 10,
  max: 1,
  onnotice: false,
  prepare: false,
});

try {
  const report = await sql.begin(
    "isolation level repeatable read read only",
    async (tx) => {
      await tx`SET LOCAL statement_timeout = '10s'`;
      const [legacyClosures] = await tx`
      WITH resumable AS (
        SELECT settings."userId", settings."deletionRequestedAt"
        FROM "billingAccountSettings" AS settings
        WHERE settings."deletionRequestedAt" IS NOT NULL
          AND settings."deletionCleanupStartedAt" IS NULL
          AND EXISTS (
            SELECT 1 FROM "billingSubscription" AS subscription
            WHERE subscription."userId" = settings."userId"
              AND subscription.status IN ('active', 'trialing', 'past_due', 'pending')
              AND subscription."currentPeriodEnd" > settings."deletionRequestedAt"
          )
      )
      SELECT (SELECT count(*) FROM resumable) AS "accounts",
             (
               SELECT count(*)
               FROM "organization" AS team
               JOIN resumable ON resumable."userId" = team."billingOwnerUserId"
               WHERE team."billingDeletionRequestedAt" = resumable."deletionRequestedAt"
             ) AS "matchingTeamFlags"
    `;
      const deferredEvents = await tx`
      SELECT CASE "scope" WHEN 'account' THEN 'account' WHEN 'team' THEN 'team' ELSE 'other' END AS scope,
             CASE "polarEventDeferredReason"
               WHEN 'closed_period' THEN 'closed_period'
               WHEN 'unconfirmed_period' THEN 'unconfirmed_period'
               ELSE 'other'
             END AS reason,
             "polarEventAttemptedAt" IS NOT NULL AS "providerAttempted",
             count(*) AS events
      FROM "billingCreditUsageEvent"
      WHERE "polarEventDeferredAt" IS NOT NULL
        AND "polarEventReportedAt" IS NULL
        AND "liabilityWrittenOffAt" IS NULL
        AND "billableCostMicroCents" > 0
      GROUP BY 1, 2, 3
      ORDER BY 1, 2, 3
    `;
      return { deferredEvents, legacyClosures };
    }
  );
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  await sql.end({ timeout: 1 });
}
