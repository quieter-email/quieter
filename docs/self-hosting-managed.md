# Run managed mail on your own domain

Use the experimental `managed` profile to host team mailboxes, attachments, live updates and a transactional API. You control the database, Cloudflare account, AWS account and DNS. Google handles sign-in. This profile needs no Gmail OAuth client, Polar subscription, AI key or Quieter Domain Connect registration.

**Start with a test subdomain that has never received mail.** Local checks used real application handlers, PostgreSQL and simulated provider traffic. A live deployment and delivery through a real domain still need verification. Leave customer MX records and existing SES routing alone during evaluation.

## Prepare the installation

Preview the requirements offline from the repository root. Omit the IMAP flag to leave the gateway off.

```sh
vp run self-host:plan --profile managed --domain app.example.org --live-domain updates.example.org --imap-domain imap.example.org
```

1. Follow [private web setup](self-hosting-deployment.md) through environment configuration. Choose PlanetScale with TIN or [PostgreSQL without TIN](self-hosting-postgres.md). Use a new installation or upgrade the web-only profile. The release blocks switching between Gmail and managed mail. For both providers and public signup, use a separate [business installation](self-hosting-business.md).
2. Reserve separate service hostnames in the same active Cloudflare zone. Keep the web hostname, such as `app.example.org`, separate from the test mail domain, such as `trial.example.org`. The latter can use any DNS provider. Use the [approved-user and auth email settings](self-hosting-gmail.md) if needed. The optional invitation and recovery relay needs its own hostname and key.
3. Choose a dedicated AWS account and an [SES receiving region](https://docs.aws.amazon.com/general/latest/gr/ses.html). Request [production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) there. Preview checks the account, region, sending status, quotas, identities and existing receipt rules. A healthy account with sending enabled and production access is required. Workers use Hyperdrive. Lambda needs direct verified TLS access to the same database with the runtime role.
4. Configure [GitHub OIDC for AWS](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws). Restrict the role trust to audience `sts.amazonaws.com` and subject `repo:OWNER/REPO:environment:self-host`. Restrict the environment to protected `main`. Scope the role to the chosen account and region. Allow STS caller identity, SES account, identity and rule inspection, and SST provisioning for SES, S3, SNS, SQS, Lambda, EventBridge, CloudWatch Logs and alarms, IAM roles, policies, pass-role and Worker signing users. The deploy role does not need to activate a rule set. Keep that permission with the mail administrator.
5. Extend the operator Cloudflare token for Workers, custom domains, Durable Objects, cron, queues, R2 bucket management and reading [public access settings](https://developers.cloudflare.com/r2/buckets/public-buckets/). Keep the database and SST permissions from the web setup.

Add these variables to the fork's protected **self-host** environment.

| Variable                    | Example                          |
| --------------------------- | -------------------------------- |
| `SELF_HOST_PROFILE`         | `managed`                        |
| `SELF_HOST_AWS_ACCOUNT_ID`  | `123456789012`                   |
| `SELF_HOST_AWS_REGION`      | `eu-central-1`                   |
| `SELF_HOST_API_DOMAIN`      | `api.example.org`                |
| `SELF_HOST_LIVE_DOMAIN`     | `updates.example.org`            |
| `SELF_HOST_DISPATCH_DOMAIN` | `dispatch.example.org`           |
| `SELF_HOST_IMAP_DOMAIN`     | Leave empty unless enabling IMAP |

## Provision storage and deploy

1. Save the OIDC role ARN as the environment secret `SELF_HOST_AWS_ROLE_ARN`. In **Actions → Self-host Quieter**, choose **prepare-storage** and confirm the web hostname. This creates only the private R2 bucket `operator-REPOSITORY_ID-raw-mail`. If it already exists, confirm that this installation owns it. Never reuse another application's bucket. Keep the public development URL disabled and remove any custom domain before storing mail.
2. Create an [R2 Object Read & Write token](https://developers.cloudflare.com/r2/api/tokens/) scoped to that bucket. Save the S3-compatible credentials as `SELF_HOST_R2_ACCESS_KEY_ID` and `SELF_HOST_R2_SECRET_ACCESS_KEY`. Keep access to the separate SST state bucket private.
3. Choose **preview**. Check the printed account, hostnames, region, existing active rule set and costs. Preview reads metadata only. If any target is unexpected, stop. Review the infrastructure and migrations on the same commit before approving **deploy**.
4. Deploy checks a temporary R2 object by writing, reading and deleting it. It stores keys in SST, provisions the mail infrastructure, checks web health and the API description, then enables database dispatch. Confirm `/api/health` on the web host and `/openapi.json` on the API host. Repeat deployment to verify the keys and targets persist.

The installation creates an **inactive** SES receipt rule set named `operator-REPOSITORY_ID-mail`. S3 holds landing objects for 21 days. SNS and SQS deliver receipts to Lambda. Private R2 holds canonical messages and attachments. A separate SES configuration set reports delivery, bounces and complaints. Monitor the receipt backlog and both dead-letter alarms. Connect your alert destination to the alarms and verify notifications. Workers handle live updates, dispatch, maintenance and the API.

You pay provider charges directly. Set account budgets and monitor mail volume, storage, requests and egress. The app uses the [Managed resource limits](../packages/billing/src/plans.ts) across an owner's teams. It records usage without charging Polar credits. AI, bulk jobs, scheduled sending and Undo Send stay off.

## Monthly mail limit

Set `SELF_HOST_MONTHLY_MAIL_CENTS` in the protected environment to a whole number of USD cents from 0 to 100000000. A private managed installation defaults to 2500 ($25). Business installations require an explicit value. Zero stops new managed sends. A deployment applies changes to the current month without clearing usage.

The app estimates SES charges across all teams in each UTC calendar month. It reserves the estimate before submitting an outbound message from compose or the API. A rejected or uncertain submission still counts. A retry of an already accepted send does not charge it again. A delivered incoming message counts once even when several teams receive it. Incoming messages can take usage over the threshold because SES has already accepted them. Existing usage before this migration is not backfilled.

This controls new outbound submissions only. Set provider budgets separately for actual AWS and Cloudflare invoices, including storage, bounces and undelivered receipts. Gmail and your independent auth relay are outside this calculation.

## Verify the domain before moving MX

1. Sign in as the owner. In team settings add the test domain. For send-only use, choose that mode and skip incoming routing. Use the generated DNS values for your installation.
2. Publish the ownership TXT record first. Add the three DKIM CNAMEs, the bounce subdomain MX and its SPF TXT record. Keep mail records unproxied. Review DMARC and preserve any existing policy. **Leave the incoming MX unchanged.** The bounce MX and incoming MX serve different purposes.
3. Choose **Verify and set up routing**. After ownership passes, Quieter can create the domain-specific rule in the dedicated set. It refuses to overwrite a different rule or take over another installation's identity. Check the SES identity, DKIM and custom MAIL FROM status in the selected region.
4. Inspect the active SES rule set again and compare it with the dedicated set. Check the recipient, S3 bucket and prefix, receipt role and SNS topic. [Only one rule set can be active per region](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-receipt-rules-console-walkthrough.html). **If another set serves any domain, leave it active.** Use an isolated account or region for the new installation. When the target is clear, the mail administrator can explicitly activate the dedicated set in SES.
5. Publish the incoming MX shown in settings and verify again. Create the mailbox and grant access to specific team members. Keep the test domain isolated until delivery and access checks pass.

## Exercise delivery and recovery

- Send from an external test account with an attachment. Check the inbox and downloaded bytes. Replay the same synthetic notification in an isolated test environment. Confirm a single message and usage entry. Check that a second domain still receives mail.
- Reply from the managed mailbox. Confirm delivery and authentication headers. Create a team API key in Console. Use the operator API origin and the version in its OpenAPI document. Keep this key separate from the relay, ingest, live signing and IMAP keys.
- Send the same API request twice with the same idempotency key. Expect the same message ID, first with HTTP 201 and then 200. Changed content with that key should return 409. If a submission has an uncertain outcome, check send status before retrying. Never change the key just to retry.
- Use the [SES mailbox simulator](https://docs.aws.amazon.com/ses/latest/dg/send-an-email-from-console.html) for a bounce. Confirm the delivery event and suppression before another send. Revoke a reader's grant and verify that the reader loses mailbox, attachment and live access while a manager retains access.

For a dedicated test recipient, set `MAIL_API_ORIGIN`, `TEAM_API_KEY` and the sender and recipient in the example. Use a new idempotency key for each distinct message.

```sh
curl --fail-with-body "$MAIL_API_ORIGIN/api/send" \
  -H "Authorization: Bearer $TEAM_API_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Quieter-Version: 2026-10' \
  -H 'Idempotency-Key: managed-mail-smoke-01' \
  --data '{"from":"test@trial.example.org","to":"recipient@example.net","subject":"Mail check","text":"Delivery check"}'
```

## Optional IMAP

Set `SELF_HOST_IMAP_DOMAIN` to an unused hostname such as `imap.example.org`. Supply `SELF_HOST_IMAP_CERT_BASE64` and `SELF_HOST_IMAP_KEY_BASE64` as separate environment secrets containing the single-line base64 PEM chain and unencrypted matching key. Preview checks the hostname, key and remaining validity. Allow SST to create a VPC, ECR image, ECS cluster, two Fargate tasks, network load balancer and an unproxied DNS record. These resources incur ongoing charges.

Deploy, verify the certificate chain on port 993 and enable IMAP for the mailbox. Issue a mailbox app password. Check LOGIN and LIST, then revoke access and recheck the session. Renew before the certificate has seven days left. Replace both secrets and redeploy to roll the tasks. If renewal fails, restore the previous still-valid pair and redeploy. See the [gateway guide](../apps/imap-gateway/README.md).

## Roll back safely

Before cutover, save the previous DNS values, TTLs and active rule set, and back up the database, R2 objects, SST state and keys together. If delivery fails, restore the previous incoming MX and keep both paths available during DNS propagation. Recheck all domains before any regional rule change. Inspect queues and dead letters before replaying a receipt. Preserve original message IDs. For application rollback, revert through protected main with compatible migrations and the same profile, keys and targets. Removing managed mail or changing an installed IMAP hostname requires a separate decommission plan. Never delete state to bypass a failed check.
