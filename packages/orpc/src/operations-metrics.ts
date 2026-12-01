import type { DatabaseClient } from "@quieter/database/client";
import {
  billingCreditUsageEvent,
  billingSubscription,
  mailbox,
  organizationMailUsageEvent,
  user,
  waitlistSignup,
} from "@quieter/database/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";

import type { OperationsRange } from "./operations-range";
import { canonicalWaitlistEmail } from "./waitlist";

const nonnegativeCount = z.number().int().nonnegative();
const bucketSchema = z.object({
  aiUsageCredits: z.number().nonnegative(),
  aiUsageEvents: nonnegativeCount,
  endDate: z.iso.date(),
  managedInboundMessages: nonnegativeCount,
  managedOutboundRecipients: nonnegativeCount,
  retainedAccounts: nonnegativeCount,
  startDate: z.iso.date(),
  waitlistSignups: nonnegativeCount,
});
const sampleSchema = z.object({
  bucketSize: z.number().int().positive(),
  buckets: z.array(bucketSchema),
  completedOnboardingUsers: nonnegativeCount,
  connectedMailboxes: nonnegativeCount,
  gmailMailboxes: nonnegativeCount,
  managedPrivateMailboxes: nonnegativeCount,
  managedSharedMailboxes: nonnegativeCount,
  managedSubscriptions: nonnegativeCount,
  managedSubscriptionsInRange: nonnegativeCount,
  proSubscriptions: nonnegativeCount,
  proSubscriptionsInRange: nonnegativeCount,
  totalUsers: nonnegativeCount,
});

// Preview fixture IDs are deliberately distinct from generated account and mailbox IDs.
const realAccount = sql`${user.id} not like 'preview-%-user'`;
const realMailbox = sql`${mailbox.id} not like 'demo:%'`;

export const getOperationsOverview = async ({
  db,
  days,
}: {
  db: DatabaseClient;
  days: OperationsRange;
}) => {
  const now = new Date();
  const asOf = now.toISOString();
  const windowStart = new Date(now);
  windowStart.setUTCHours(0, 0, 0, 0);
  if (days !== "all") {
    windowStart.setUTCDate(windowStart.getUTCDate() - (days - 1));
  }
  const start = windowStart.toISOString();
  const historicalStart =
    days === "all"
      ? sql`least(
        ${start}::timestamp,
        (select min(${user.createdAt}) from ${user} where ${realAccount}),
        (select min(${waitlistSignup.createdAt}) from ${waitlistSignup}),
        (select min(${billingCreditUsageEvent.createdAt}) from ${billingCreditUsageEvent}
         where ${billingCreditUsageEvent.category} = 'ai'),
        (select min(${organizationMailUsageEvent.createdAt}) from ${organizationMailUsageEvent}),
        (select min(${mailbox.createdAt}) from ${mailbox} where ${realMailbox}),
        (select min(${billingSubscription.createdAt}) from ${billingSubscription})
      )`
      : sql`${start}::timestamp`;

  const [row] = await db.execute(sql`
    with period as (
      select date_trunc('day', ${historicalStart}) as utc_start_at,
             ${asOf}::timestamp as utc_as_of
    ), bounds as (
      select *, greatest(1, ceil((utc_as_of::date - utc_start_at::date + 1) / 12.0)::int) as bucket_days
      from period
    ), accounts as (
      select case when ${user.createdAt} >= utc_start_at
                   then (${user.createdAt}::date - utc_start_at::date) / bucket_days
             end as bucket,
             count(*) as accounts,
             count(*) filter (where ${user.onboardingCompletedAt} < utc_as_of) as onboarded
      from ${user}, bounds
      where ${realAccount} and ${user.createdAt} < utc_as_of
      group by 1
    ), first_waitlist_signup as (
      select min(${waitlistSignup.createdAt}) as created_at
      from ${waitlistSignup}
      group by ${canonicalWaitlistEmail}
    ), waitlist as (
      select (created_at::date - utc_start_at::date) / bucket_days as bucket, count(*) as signups
      from first_waitlist_signup, bounds
      where created_at >= utc_start_at and created_at < utc_as_of
      group by 1
    ), ai_usage as (
      select (${billingCreditUsageEvent.createdAt}::date - utc_start_at::date) / bucket_days as bucket,
             count(*) as events,
             sum(${billingCreditUsageEvent.costMicroCents}) / 1000000.0 as credits
      from ${billingCreditUsageEvent}, bounds
      where ${billingCreditUsageEvent.category} = 'ai'
        and ${billingCreditUsageEvent.createdAt} >= utc_start_at
        and ${billingCreditUsageEvent.createdAt} < utc_as_of
      group by 1
    ), managed_mail as (
      select (${organizationMailUsageEvent.createdAt}::date - utc_start_at::date) / bucket_days as bucket,
             sum(${organizationMailUsageEvent.messageCount})
               filter (where ${organizationMailUsageEvent.direction} = 'inbound') as inbound,
             sum(${organizationMailUsageEvent.messageCount})
               filter (where ${organizationMailUsageEvent.direction} = 'outbound') as outbound
      from ${organizationMailUsageEvent}, bounds
      where ${organizationMailUsageEvent.createdAt} >= utc_start_at
        and ${organizationMailUsageEvent.createdAt} < utc_as_of
      group by 1
    ), chart as (
      select json_agg(json_build_object(
        'startDate', to_char(utc_start_at::date + bucket * bucket_days, 'YYYY-MM-DD'),
        'endDate', to_char(least(utc_start_at::date + (bucket + 1) * bucket_days - 1, utc_as_of::date), 'YYYY-MM-DD'),
        'retainedAccounts', coalesce(accounts.accounts, 0),
        'waitlistSignups', coalesce(waitlist.signups, 0),
        'aiUsageEvents', coalesce(ai_usage.events, 0),
        'aiUsageCredits', coalesce(ai_usage.credits, 0),
        'managedInboundMessages', coalesce(managed_mail.inbound, 0),
        'managedOutboundRecipients', coalesce(managed_mail.outbound, 0)
      ) order by bucket) as buckets
      from bounds
      cross join lateral generate_series(0, (utc_as_of::date - utc_start_at::date) / bucket_days) as series(bucket)
      left join accounts using (bucket)
      left join waitlist using (bucket)
      left join ai_usage using (bucket)
      left join managed_mail using (bucket)
    ), subscriptions as (
      select (count(*) filter (where ${billingSubscription.plan} = 'pro'))::double precision as "proSubscriptions",
             (count(*) filter (where ${billingSubscription.plan} = 'managed'))::double precision as "managedSubscriptions",
             (count(*) filter (where ${billingSubscription.plan} = 'pro' and ${billingSubscription.createdAt} >= utc_start_at))::double precision
               as "proSubscriptionsInRange",
             (count(*) filter (where ${billingSubscription.plan} = 'managed' and ${billingSubscription.createdAt} >= utc_start_at))::double precision
               as "managedSubscriptionsInRange"
      from ${billingSubscription}, bounds
      where ${billingSubscription.status} in ('active', 'trialing') and ${billingSubscription.createdAt} < utc_as_of
    ), mailboxes as (
      select (count(*) filter (where ${mailbox.status} = 'connected'))::double precision as "connectedMailboxes",
             (count(*) filter (where ${mailbox.provider} = 'gmail' and ${mailbox.createdAt} >= utc_start_at))::double precision
               as "gmailMailboxes",
             (count(*) filter (where ${mailbox.provider} = 'managed' and ${mailbox.accessMode} = 'private' and ${mailbox.createdAt} >= utc_start_at))::double precision
               as "managedPrivateMailboxes",
             (count(*) filter (where ${mailbox.provider} = 'managed' and ${mailbox.accessMode} = 'shared' and ${mailbox.createdAt} >= utc_start_at))::double precision
               as "managedSharedMailboxes"
      from ${mailbox}, bounds
      where ${realMailbox} and ${mailbox.createdAt} < utc_as_of
    ), account_totals as (
      select coalesce(sum(accounts), 0)::double precision as "totalUsers",
             coalesce(sum(onboarded), 0)::double precision as "completedOnboardingUsers"
      from accounts
    )
    select bucket_days as "bucketSize", chart.buckets, account_totals.*, subscriptions.*, mailboxes.*
    from bounds cross join chart cross join account_totals cross join subscriptions cross join mailboxes
  `);

  const sample = sampleSchema.parse(row);
  return {
    asOf,
    bucketSize: sample.bucketSize,
    buckets: sample.buckets,
    kpis: {
      activeSubscriptions:
        sample.proSubscriptions + sample.managedSubscriptions,
      aiUsageEvents: sample.buckets.reduce(
        (sum, point) => sum + point.aiUsageEvents,
        0
      ),
      completedOnboardingUsers: sample.completedOnboardingUsers,
      connectedMailboxes: sample.connectedMailboxes,
      totalUsers: sample.totalUsers,
    },
    mailboxMix: {
      gmail: sample.gmailMailboxes,
      managedPrivate: sample.managedPrivateMailboxes,
      managedShared: sample.managedSharedMailboxes,
    },
    subscriptionMix: {
      managed: sample.managedSubscriptionsInRange,
      pro: sample.proSubscriptionsInRange,
    },
  };
};
