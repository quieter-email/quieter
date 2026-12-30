# Run a private Gmail client

Start with the [private web setup](self-hosting-deployment.md). Use your fork, Cloudflare account, PlanetScale Postgres with TIN or [PostgreSQL without TIN](self-hosting-postgres.md), Google project and HTTPS hostname. You can enable Gmail on the first deploy or upgrade an existing private installation. No AWS mail resources, Polar subscription, AI key or Quieter service account is required.

This is experimental. Use a dedicated test mailbox until you have verified your own deployment, recovery and backups. Local verification used synthetic Gmail responses. A live operator deployment and watch renewal still need confirmation.

| GitHub environment variable `SELF_HOST_PROFILE` | What runs |
| --- | --- |
| `web` or unset | Private web app with Google sign-in |
| `gmail` | Web app plus Gmail inbox, search, labels, drafts and immediate sending. Refresh and polling work without Pub/Sub |
| `gmail-live` | Gmail plus authenticated push, background sync, watch renewal and live updates |

Sending goes directly through the connected Gmail account. **Send takes effect immediately.** Undo Send, scheduling, snoozing, follow-up reminders, background bulk actions, tracking, AI, managed domains and the public sending API are unavailable. Existing team and mailbox limits still apply. The private release does not provision message body storage. Treat the database as sensitive mail data.

## Connect Gmail

1. In Google Cloud, enable the Gmail API and configure the OAuth consent screen. Add the test users for both sign-in and mailbox access. Keep the sign-in web client and its redirect `https://mail.example.org/api/auth/callback/google`.
2. Create a **second web OAuth client** for Gmail. Register exactly `https://mail.example.org/api/gmail/callback`. Replace the hostname in both URLs. Use separate client IDs and secrets. Consider a separate Google project for sign-in so removing mailbox grants cannot also remove sign-in consent.
3. In the fork's protected GitHub environment named `self-host`, set the variable `SELF_HOST_PROFILE=gmail`. Add secrets `SELF_HOST_GOOGLE_GMAIL_CLIENT_ID` and `SELF_HOST_GOOGLE_GMAIL_CLIENT_SECRET`. Keep the [base settings](self-hosting-deployment.md#configure-the-self-host-environment) in place.
4. Run **Self-host private web** in preview mode. Check both redirects, the account, DNS and database target. Review the code and costs before deploying the same revision. The release generates and retains the token encryption keys in SST. Back up the private state and keys together with the database.
5. Sign in with the designated Google identity. Under **Settings → Mailboxes → Add mailbox**, choose Gmail. Consent with the dedicated mailbox. Only the connecting user can access that inbox. Calendar access requires separate consent and the Google Calendar API.

The app uses PKCE for Gmail and refreshes tokens on the server. Stored credentials are bound to their owner, mailbox and purpose. Google classifies `https://mail.google.com/` as a [restricted Gmail scope](https://developers.google.com/workspace/gmail/api/auth/scopes). Review Google's verification and security assessment requirements before expanding access. External apps in Testing typically receive [seven-day refresh tokens](https://developers.google.com/identity/protocols/oauth2#expiration) for Gmail. A successful sign-in alone never grants mailbox access.

## Invite another user or enable recovery

The designated owner is the only installation administrator. To approve additional Google identities, set the **secret** `SELF_HOST_ALLOWED_EMAILS` to a comma-separated list of up to 50 addresses and redeploy. Approval alone grants neither team membership nor access to another person's Gmail. Removing an address and redeploying revokes installation access. When changing owners, remove the old address from this list as well if appropriate.

For email invitations and recovery links, configure an independent HTTPS relay. Both settings are optional as a pair. Set the **variable** `SELF_HOST_AUTH_MAIL_DOMAIN` to a separate hostname such as `relay.example.org` and the **secret** `SELF_HOST_AUTH_MAIL_API_KEY` to its bearer key. Authorize the sender `auth@YOUR_WEB_HOST`. The app sends JSON fields `from`, `to`, `subject`, `html` and `text` to `POST /api/send` with `Quieter-Version: 2026-10`. Return a 2xx response on success. Redirects fail. Protect link contents from logging. Test delivery and recovery before relying on the relay.

Invite approved addresses in team settings. Recipients must use their approved Google account for first sign-in. Recovery links work only for existing verified accounts. Without a relay, use Google directly.

## Add live updates

Use one watch owner per mailbox. Do not share the test mailbox with another installation, staging or local watch process. Pick an unused second hostname in the same Cloudflare zone. Enable Workers Paid, Queues, Durable Objects and cron triggers. Extend the deployment token's access to manage queues, consumers and Worker schedules.

Set these variables in the same GitHub environment. Use the project that owns the Gmail OAuth client.

| Variable | Example |
| --- | --- |
| `SELF_HOST_PROFILE` | `gmail-live` |
| `SELF_HOST_LIVE_DOMAIN` | `live.example.org` |
| `SELF_HOST_GOOGLE_PROJECT` | `example-inbox` |
| `SELF_HOST_PUSH_SERVICE_ACCOUNT` | `gmail-push@example-inbox.iam.gserviceaccount.com` |

Preview the release. Match the project, numeric fork ID, topic, subscription and push URL printed by the workflow. The Cloudflare release creates a second Worker, three Durable Object classes, a queue, a dead-letter queue and a minute-by-minute repair trigger. **You create the Google resources.** These commands are for a fresh project. Inspect existing resources before reusing them. See [Gmail push notifications](https://developers.google.com/workspace/gmail/api/guides/push) and [authenticated Pub/Sub push](https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions).

```sh
PROJECT=example-inbox
REPOSITORY_ID=123456
PUSH_URL=https://live.example.org/gmail/pubsub
NAME="operator-${REPOSITORY_ID}-gmail"
PUSH_ID="gmail-push@${PROJECT}.iam.gserviceaccount.com"
NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')

gcloud services enable gmail.googleapis.com pubsub.googleapis.com iam.googleapis.com --project="$PROJECT"
gcloud iam service-accounts create gmail-push --project="$PROJECT"
gcloud pubsub topics create "$NAME" --project="$PROJECT"
gcloud pubsub topics add-iam-policy-binding "$NAME" --project="$PROJECT" \
  --member=serviceAccount:gmail-api-push@system.gserviceaccount.com \
  --role=roles/pubsub.publisher
gcloud iam service-accounts add-iam-policy-binding "$PUSH_ID" --project="$PROJECT" \
  --member="serviceAccount:service-${NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com" \
  --role=roles/iam.serviceAccountTokenCreator
gcloud pubsub subscriptions create "$NAME" --project="$PROJECT" --topic="$NAME" \
  --push-endpoint="$PUSH_URL" --push-auth-service-account="$PUSH_ID" \
  --push-auth-token-audience="$PUSH_URL" --expiration-period=never
```

The operator creating the subscription needs permission to act as the push identity. Keep the default wrapped delivery format. The push identity needs no downloaded private key. Deploy after the topic and permissions are ready. Pub/Sub can retry deliveries while the endpoint comes online. The Worker verifies the Google token, identity, audience and subscription. Existing connected accounts enter the scheduler through the repair sweep.

## Verify and recover

- Read a test thread, search for it, save a draft and send to a second test address. Verify a single copy in Sent. Try a second approved account and confirm it cannot see the first user's mailbox. Reconnect with the original Google account.
- For live mode, send a test message from another account. Confirm the inbox updates without a reload. Check Pub/Sub delivery, Worker errors and the dead-letter queue. On a disposable installation, pause push delivery briefly, send another test message, resume delivery and confirm history catches up. Verify that watch expiration advances before the [Gmail renewal deadline](https://developers.google.com/workspace/gmail/api/guides/push#renewing_mailbox_watch).
- Disconnect in mailbox settings. Confirm access is gone. Disconnect removes local credentials. To revoke Google's grant, also remove the application in [Google Account connections](https://myaccount.google.com/connections). Review the affected Google project first.
- Repeat the protected deployment and verify existing sessions and credentials. If keys are missing, restore the original state. Never generate replacements over encrypted mailboxes. Downgrading the profile or changing the pinned live target requires a separate decommission plan. Review watchers, subscriptions and retained resources before removing infrastructure.
