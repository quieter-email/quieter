# Run a mail business on your own accounts

Use the experimental `business` profile for public Google signup, Gmail, managed mail, the transactional API and paid plans. You own the customer accounts, domains, mail, billing catalog and support address. The default database is PlanetScale Postgres with TIN, vector and pg_trgm. The [PostgreSQL option](self-hosting-postgres.md) also works with this profile.

**Start with a separate sandbox installation.** A verified Google account can sign up even if the address is absent from the private allowlist. Sandbox payments can unlock real mail services and incur provider charges. Restrict your Google sign-in client to test users, use a test domain and keep real customer data out of this installation. End-to-end deployment and payment processing on live provider accounts still need verification.

For a private installation, choose [Gmail](self-hosting-gmail.md) or [managed mail](self-hosting-managed.md). Neither needs Polar. A release cannot switch a private installation to public signup, change its Polar organization or products, or move between sandbox and production. Use a fresh repository ID, database, hostnames and isolated provider resources for each installation.

## Prepare the release

Run the offline planner from a checkout. Replace the sample hostnames with your own.

```sh
vp run self-host:plan --profile business --domain mail.example.org \
  --live-domain live.example.org --gmail-domain push.example.org
```

1. Follow [web setup](self-hosting-deployment.md) through the protected GitHub environment, database roles, Cloudflare and Google sign-in. Keep the owner email for platform operations. Other verified customers cannot administer the installation. Do not deploy the private profile first.
2. Follow [managed mail setup](self-hosting-managed.md) for AWS, OIDC, the raw mail bucket, API, dispatch and live hostnames. Use `SELF_HOST_PROFILE=business` throughout. Leave IMAP off unless you have its certificate and gateway configuration. Leave the existing SES rule set and MX records in place.
3. Add the separate [Gmail OAuth client and Pub/Sub resources](self-hosting-gmail.md). Use `SELF_HOST_GMAIL_DOMAIN=push.example.org` for both the push endpoint and OIDC audience at `https://push.example.org/gmail/pubsub`. Keep `SELF_HOST_LIVE_DOMAIN=live.example.org` for the shared inbox connection at `wss://live.example.org/mail/live`.
4. Configure the [independent transactional relay](self-hosting-gmail.md) for sign-in links, invitations and billing notices. Permit the sender below. Store its bearer key as the environment secret `SELF_HOST_AUTH_MAIL_API_KEY`. It must work before customers have a paid mailbox.

Set the following **variables** in the fork's protected `self-host` environment. Keep all service hostnames distinct.

| Variable | Example |
| --- | --- |
| `SELF_HOST_PROFILE` | `business` |
| `SELF_HOST_PUBLIC_SIGNUP` | `true` |
| `SELF_HOST_GMAIL_DOMAIN` | `push.example.org` |
| `SELF_HOST_MONTHLY_MAIL_CENTS` | `2500` for a $25 monthly outbound cutoff based on estimated SES usage |
| `SELF_HOST_BRAND` | `Juniper Mail` |
| `SELF_HOST_AUTH_MAIL_DOMAIN` | `relay.example.org` |
| `SELF_HOST_AUTH_MAIL_SENDER` | `accounts@example.org` |
| `SELF_HOST_SUPPORT_EMAIL` | `support@example.org` |
| `SELF_HOST_SITE_URL` | `https://example.org` |
| `SELF_HOST_PRIVACY_URL` | `https://example.org/privacy` |
| `SELF_HOST_TERMS_URL` | `https://example.org/terms` |
| `SELF_HOST_DESKTOP` | Leave empty unless distributing your own [desktop build](desktop.md) |

Host public pages separately from the app. The app directs visitors to those pages and uses your support address. Invitees sign up with verified Google accounts. Magic links work for existing verified accounts. Connecting Gmail requires a separate grant. A plan never grants access to someone else's inbox.

## Connect Polar

Use a dedicated Polar organization on the chosen server. Create three private products. Keep the prices aligned with the [app catalog](../packages/billing/src/plans.ts). Create a separate organization and products for production.

| Environment variable | Value |
| --- | --- |
| `SELF_HOST_POLAR_SERVER` | `sandbox` for rehearsal or `production` for real payments |
| `SELF_HOST_POLAR_ORGANIZATION_ID` | Your organization UUID |
| `SELF_HOST_POLAR_MANAGED_ID` | Product UUID for Managed, $15 USD monthly with $10 included usage |
| `SELF_HOST_POLAR_PRO_ID` | Product UUID for Pro, $25 USD monthly with $20 included usage and higher resource limits |
| `SELF_HOST_POLAR_CREDITS_ID` | Product UUID for one-time credits with a fixed USD price. Checkout sets the purchase amount |

Store an organization access token as **secret** `SELF_HOST_POLAR_ACCESS_TOKEN`. Use the same server and organization for the catalog, token and webhook. Choose the raw JSON format and Standard Webhooks signatures. Enable exactly one endpoint at `https://mail.example.org/api/auth/polar/webhooks`. Store the endpoint signing secret as **secret** `SELF_HOST_POLAR_WEBHOOK_SECRET`.

Preview reads organizations, products and webhook endpoint settings. It compares the endpoint signing secret and prices with your configuration. It does not read customer records or verify write permissions. Grant runtime access for checkout creation and recovery, customer and subscription lookup, portal sessions, order and dispute lookup, and usage reporting. Exercise those permissions in sandbox before accepting real payments.

Subscribe to the following events. The release reports missing pause, resume and dispute events as optional because availability varies by provider API version.

- Subscription events include `subscription.created`, `subscription.updated`, `subscription.active`, `subscription.canceled`, `subscription.uncanceled`, `subscription.past_due`, `subscription.revoked`, `subscription.cycled`, `subscription.migrated`, `subscription.paused` and `subscription.resumed` where available.
- Credit and dispute events include `order.paid`, `order.updated`, `order.refunded`, `dispute.created` and `dispute.updated`.

Customer usage and the installation budget are separate. A paying account funds only the teams it accepts. The [monthly SES cutoff](self-hosting-managed.md#monthly-mail-limit) applies across all teams, including paid accounts. Automatic top-ups and AI spending stay off. Keep separate provider budgets for infrastructure and inbound traffic.

## Rehearse before accepting customers

1. Run **prepare-storage** and configure the bucket-scoped credentials as in managed mail setup. Run **preview**. Confirm the repository, database, Google audience, Polar server and catalog, AWS account, region and monthly limit before approving **deploy**. The protected deployment applies migrations and publishes the app. It does not activate SES rules or change MX.
2. Sign in as owner and as a separate test customer. Check branding, policy links, relay delivery and administrator restrictions. Connect Gmail as the customer. Check that the owner cannot open the customer's Gmail.
3. Buy a sandbox plan. Confirm the return URL points to your app and the plan and credit balance update. Redeliver the same signed event from Polar and confirm the balance stays unchanged. Buy credits once, replay the paid order and check for a single credit. Cancel, check the paid-through date, then verify expiry and reactivation.
4. Use a test domain for the [routing and delivery checks](self-hosting-managed.md). Verify access before and after revoking a mailbox grant. Set the monthly limit to zero on the test installation, redeploy and confirm that both compose and API sends stop before submission. Restore the limit and check delivery again.
5. Check browser requests, mail links and webhook deliveries against your configured hosts. [SDK callers](../packages/sdk/README.md) must pass the operator API origin. The release omits analytics, error reporting, AI, MCP, third-party connectors, agent inboxes and deferred delivery. The optional desktop build shares the upstream application identity and callback scheme. Use one build per machine.

For a rollback, revert through the same protected branch and retain the original installation, database, secrets and catalog. Pause signups through the Google client and stop new managed sends with a zero limit if necessary. Neither measure cancels subscriptions, stops existing sessions or blocks incoming mail. Reconcile outstanding charges and webhook deliveries before retiring a deployment.
