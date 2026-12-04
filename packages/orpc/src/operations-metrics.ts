import type { DatabaseClient } from "@quieter/database/client";
import {
  billingCreditUsageEvent,
  billingSubscription,
  mailbox,
  organizationMailUsageEvent,
  user,
  waitlistAccessNotice,
  waitlistSignup,
} from "@quieter/database/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";

import type { OperationsRange } from "./operations-range";
import { resolveOperationsRange } from "./operations-range";
import { canonicalWaitlistEmail } from "./waitlist";

const nonnegativeCount = z.number().int().nonnegative();
const bucketSchema = z.object({
  aiUsageCredits: z.number().nonnegative(),
  aiUsageEvents: nonnegativeCount,
  endDate: z.iso.date(),
  mailboxesCreated: nonnegativeCount,
  managedInboundMessages: nonnegativeCount,
  managedOutboundRecipients: nonnegativeCount,
  onboardingCompletions: nonnegativeCount,
  retainedAccounts: nonnegativeCount,
  startDate: z.iso.date(),
  waitlistApprovals: nonnegativeCount,
  waitlistNoticesSent: nonnegativeCount,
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
  startDate: z.iso.date(),
  totalUsers: nonnegativeCount,
  waitlistAwaitingNotice: nonnegativeCount,
  waitlistPending: nonnegativeCount,
});

// Preview fixture IDs are deliberately distinct from generated account and mailbox IDs.
const realAccount = sql`${user.id} not like 'preview-%-user'`;
const realMailbox = sql`${mailbox.id} not like 'demo:%'`;
const currentSubscription = sql`${billingSubscription.status} in ('active', 'trialing')
  and ${billingSubscription.plan} in ('pro', 'managed')`;

export const getOperationsOverview = async ({
  db,
  range,
}: {
  db: DatabaseClient;
  range: OperationsRange;
}) => {
  const now = new Date();
  const asOf = now.toISOString();
  const { startDate, endDate } = resolveOperationsRange(range, now);
  const historicalStart =
    startDate === null
      ? sql`least(
        ${endDate}::timestamp,
        (select min(${user.createdAt}) from ${user} where ${realAccount}),
        (select min(${user.onboardingCompletedAt}) from ${user} where ${realAccount}),
        (select min(${waitlistSignup.createdAt}) from ${waitlistSignup}),
        (select min(${waitlistAccessNotice.approvedAt}) at time zone 'UTC' from ${waitlistAccessNotice}),
        (select min(${waitlistAccessNotice.recordedSentAt}) at time zone 'UTC' from ${waitlistAccessNotice}),
        (select min(${billingCreditUsageEvent.createdAt}) from ${billingCreditUsageEvent}
         where ${billingCreditUsageEvent.category} = 'ai'),
        (select min(${organizationMailUsageEvent.createdAt}) from ${organizationMailUsageEvent}),
        (select min(${mailbox.createdAt}) from ${mailbox} where ${realMailbox}),
        (select min(${billingSubscription.createdAt}) from ${billingSubscription} where ${currentSubscription})
      )`
      : sql`${startDate}::timestamp`;

  const [row] = await db.execute(sql`
    with period as (
      select date_trunc('day', ${historicalStart}) as utc_start_at,
             ${endDate}::date as utc_end_date,
             least(${asOf}::timestamp, ${endDate}::date + interval '1 day') as utc_end_at,
             ${asOf}::timestamp as utc_as_of
    ), bounds as (
      select *, greatest(1, ceil((utc_end_date - utc_start_at::date + 1) / 12.0)::int) as bucket_days
      from period
    ), accounts as (
      select case when event.occurred_at >= utc_start_at and event.occurred_at < utc_end_at
               then (event.occurred_at::date - utc_start_at::date) / bucket_days
             end as bucket,
             count(*) filter (where event.kind = 'created') as accounts,
             count(*) filter (where event.kind = 'onboarded') as onboarded
      from ${user}
      cross join lateral (values
        ('created', ${user.createdAt}),
        ('onboarded', ${user.onboardingCompletedAt})
      ) as event(kind, occurred_at)
      cross join bounds
      where ${realAccount} and ${user.createdAt} < utc_as_of and event.occurred_at < utc_as_of
      group by 1
    ), mailbox_creation as (
      select (${mailbox.createdAt}::date - utc_start_at::date) / bucket_days as bucket,
             count(*) as created
      from ${mailbox}, bounds
      where ${realMailbox} and ${mailbox.createdAt} >= utc_start_at and ${mailbox.createdAt} < utc_end_at
      group by 1
    ), first_waitlist_signup as (
      select ${canonicalWaitlistEmail} as canonical_email, min(${waitlistSignup.createdAt}) as created_at
      from ${waitlistSignup}, bounds
      where ${waitlistSignup.createdAt} < utc_as_of
      group by ${canonicalWaitlistEmail}
    ), waitlist as (
      select (created_at::date - utc_start_at::date) / bucket_days as bucket, count(*) as signups
      from first_waitlist_signup, bounds
      where created_at >= utc_start_at and created_at < utc_end_at
      group by 1
    ), waitlist_follow_up as (
      select (notice.occurred_at::date - utc_start_at::date) / bucket_days as bucket,
             count(*) filter (where notice.kind = 'approved') as approvals,
             count(*) filter (where notice.kind = 'sent') as sent
      from ${waitlistAccessNotice}
      cross join lateral (values
        ('approved', ${waitlistAccessNotice.approvedAt} at time zone 'UTC'),
        ('sent', ${waitlistAccessNotice.recordedSentAt} at time zone 'UTC')
      ) as notice(kind, occurred_at)
      cross join bounds
      where notice.occurred_at >= utc_start_at and notice.occurred_at < utc_end_at
      group by 1
    ), ai_usage as (
      select (${billingCreditUsageEvent.createdAt}::date - utc_start_at::date) / bucket_days as bucket,
             count(*) as events,
             sum(${billingCreditUsageEvent.costMicroCents}) / 1000000.0 as credits
      from ${billingCreditUsageEvent}, bounds
      where ${billingCreditUsageEvent.category} = 'ai'
        and ${billingCreditUsageEvent.createdAt} >= utc_start_at
        and ${billingCreditUsageEvent.createdAt} < utc_end_at
      group by 1
    ), managed_mail as (
      select (${organizationMailUsageEvent.createdAt}::date - utc_start_at::date) / bucket_days as bucket,
             sum(${organizationMailUsageEvent.messageCount})
               filter (where ${organizationMailUsageEvent.direction} = 'inbound') as inbound,
             sum(${organizationMailUsageEvent.messageCount})
               filter (where ${organizationMailUsageEvent.direction} = 'outbound') as outbound
      from ${organizationMailUsageEvent}, bounds
      where ${organizationMailUsageEvent.createdAt} >= utc_start_at
        and ${organizationMailUsageEvent.createdAt} < utc_end_at
      group by 1
    ), chart as (
      select json_agg(json_build_object(
        'startDate', to_char(utc_start_at::date + bucket * bucket_days, 'YYYY-MM-DD'),
        'endDate', to_char(least(utc_start_at::date + (bucket + 1) * bucket_days - 1, utc_end_date), 'YYYY-MM-DD'),
        'retainedAccounts', coalesce(accounts.accounts, 0),
        'onboardingCompletions', coalesce(accounts.onboarded, 0),
        'mailboxesCreated', coalesce(mailbox_creation.created, 0),
        'waitlistSignups', coalesce(waitlist.signups, 0),
        'waitlistApprovals', coalesce(waitlist_follow_up.approvals, 0),
        'waitlistNoticesSent', coalesce(waitlist_follow_up.sent, 0),
        'aiUsageEvents', coalesce(ai_usage.events, 0),
        'aiUsageCredits', coalesce(ai_usage.credits, 0),
        'managedInboundMessages', coalesce(managed_mail.inbound, 0),
        'managedOutboundRecipients', coalesce(managed_mail.outbound, 0)
      ) order by bucket) as buckets
      from bounds
      cross join lateral generate_series(0, (utc_end_date - utc_start_at::date) / bucket_days) as series(bucket)
      left join accounts using (bucket)
      left join mailbox_creation using (bucket)
      left join waitlist using (bucket)
      left join waitlist_follow_up using (bucket)
      left join ai_usage using (bucket)
      left join managed_mail using (bucket)
    ), subscriptions as (
      select (count(*) filter (where ${billingSubscription.plan} = 'pro'))::double precision as "proSubscriptions",
             (count(*) filter (where ${billingSubscription.plan} = 'managed'))::double precision as "managedSubscriptions",
             (count(*) filter (where ${billingSubscription.plan} = 'pro' and ${billingSubscription.createdAt} >= utc_start_at and ${billingSubscription.createdAt} < utc_end_at))::double precision
               as "proSubscriptionsInRange",
             (count(*) filter (where ${billingSubscription.plan} = 'managed' and ${billingSubscription.createdAt} >= utc_start_at and ${billingSubscription.createdAt} < utc_end_at))::double precision
               as "managedSubscriptionsInRange"
      from ${billingSubscription}, bounds
      where ${currentSubscription} and ${billingSubscription.createdAt} < utc_as_of
    ), mailboxes as (
      select (count(*) filter (where ${mailbox.status} = 'connected'))::double precision as "connectedMailboxes",
             (count(*) filter (where ${mailbox.provider} = 'gmail' and ${mailbox.createdAt} >= utc_start_at and ${mailbox.createdAt} < utc_end_at))::double precision
               as "gmailMailboxes",
             (count(*) filter (where ${mailbox.provider} = 'managed' and ${mailbox.accessMode} = 'private' and ${mailbox.createdAt} >= utc_start_at and ${mailbox.createdAt} < utc_end_at))::double precision
               as "managedPrivateMailboxes",
             (count(*) filter (where ${mailbox.provider} = 'managed' and ${mailbox.accessMode} = 'shared' and ${mailbox.createdAt} >= utc_start_at and ${mailbox.createdAt} < utc_end_at))::double precision
               as "managedSharedMailboxes"
      from ${mailbox}, bounds
      where ${realMailbox} and ${mailbox.createdAt} < utc_as_of
    ), account_totals as (
      select coalesce(sum(accounts), 0)::double precision as "totalUsers",
             coalesce(sum(onboarded), 0)::double precision as "completedOnboardingUsers"
      from accounts
    ), waitlist_queue as (
      select (${waitlistAccessNotice.approvedAt} at time zone 'UTC' < utc_as_of) is true as approved,
             (${waitlistAccessNotice.recordedSentAt} at time zone 'UTC' < utc_as_of) is true as sent
      from first_waitlist_signup
      left join ${waitlistAccessNotice} on ${waitlistAccessNotice.email} = first_waitlist_signup.canonical_email
      cross join bounds
    ), waitlist_totals as (
      select (count(*) filter (where not approved))::double precision as "waitlistPending",
             (count(*) filter (where approved and not sent))::double precision as "waitlistAwaitingNotice"
      from waitlist_queue
    )
    select bucket_days as "bucketSize", to_char(utc_start_at, 'YYYY-MM-DD') as "startDate",
           chart.buckets, account_totals.*, subscriptions.*, mailboxes.*, waitlist_totals.*
    from bounds cross join chart cross join account_totals cross join subscriptions cross join mailboxes
      cross join waitlist_totals
  `);

  const sample = sampleSchema.parse(row);
  return {
    asOf,
    bucketSize: sample.bucketSize,
    buckets: sample.buckets,
    endDate,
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
      waitlistAwaitingNotice: sample.waitlistAwaitingNotice,
      waitlistPending: sample.waitlistPending,
    },
    mailboxMix: {
      gmail: sample.gmailMailboxes,
      managedPrivate: sample.managedPrivateMailboxes,
      managedShared: sample.managedSharedMailboxes,
    },
    startDate: sample.startDate,
    subscriptionMix: {
      managed: sample.managedSubscriptionsInRange,
      pro: sample.proSubscriptionsInRange,
    },
  };
};
