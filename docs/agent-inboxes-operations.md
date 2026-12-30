# Operate agent inboxes

## Keys created from chat or account MCP

[Account actions](mcp.md#create-agent-inboxes-from-chat-or-account-mcp) can provision a key and create inboxes before the issuer connects an external agent. Provisioning counts toward the team key limit. Only the original issuer can collect the secret in a browser. Until collection the key has no secret hash and cannot authenticate. A conditional update stores the hash exactly once. If collection is interrupted or the secret is lost, the issuer can use **Replace secret** on the active key. This invalidates the old secret and removes its webhook subscriptions while retaining the inboxes and permissions. Reconnect the agent and subscribe again. Revocation is permanent. A different key cannot take over the inboxes.

Apply the credential migration before deploying these actions. It relaxes the hash constraint and adds nullable operation and request fields. Existing credentials keep their hashes. The unique index covers operations by team and issuer. If rolling back the app, retain the expanded schema and the uncollected records until all new writers have stopped.

## Try a hosted address locally

Use the [local development setup](development.md) with a disposable loopback PostgreSQL database named `quieter_mail_api_fixture`. Point both database URLs in the ignored `.env.local` at that database. Keep development secrets and local URLs in place. Set these values before starting the Workers.

```dotenv
QUIETER_DEPLOYMENT_ENV=local
QUIETER_AGENT_INBOXES_ENABLED=true
QUIETER_LOCAL_BILLING_BYPASS=true
QUIETER_LOCAL_MAIL_TRANSPORT=fixture
```

Run `vp run env:doctor`, then `vp run db:migrate` against the disposable database. Start `vp run dev:full`. The app and its API Workers use local mail storage. No SES credentials or public DNS records are needed.

1. Choose **User with managed mail** on the local sign-in page. Turn off demo mailbox mode in Development settings to see real mailbox rows.
2. Open **Agent inboxes** in team settings. Create an agent key without sending permission. Copy the key once. Keep it out of shell history, screenshots and logs.
3. In Bash, create a temporary inbox using the local app origin. The loop sends the same request twice. Confirm both responses have the same mailbox ID.

```bash
read -rsp 'Local agent key: ' agent_key
printf '\n'
operation_id=$(vp exec node -p 'crypto.randomUUID()')
for attempt in 1 2; do
  printf 'Authorization: Bearer %s\n' "$agent_key" |
    curl --silent --show-error --fail-with-body --header @- \
      --header 'Quieter-Version: 2026-10' \
      --json "{\"name\":\"Research\",\"expiresIn\":\"1h\",\"operationId\":\"$operation_id\"}" \
      http://localhost:3000/api/agent-inboxes/create
  printf '\n'
done
unset agent_key operation_id
```

4. Check for a generated `research-…@agents.quieter.dev` address in settings and open its mailbox. Verify that a different key cannot read it. Enable sending for the first key and use the [agent API](mcp.md) to send to `receiver@mail-api.example.test`. Check Sent. The fixture never contacts SES. To check signed notifications before retiring the inbox, use the [webhook fixture](#verify-webhook-signatures-locally).
5. Keep the inbox permanently, then retire it. Check that the key loses access and the owner retains the conversation. Revoke the key and confirm its next request returns HTTP 401.

For custom addresses, run `vp run dev:fixtures managed.preview@quieter.email` after signing in. Authorize the generated team domain on a new key and create an inbox with an unused prefix. This exercises address allocation. The local send fixture restricts recipients to `mail-api.example.test` and agent senders to that domain or `agents.quieter.dev`.

## Verify webhook signatures locally

Use an active, disposable inbox from the steps above. The fixture requires the loopback database `quieter_mail_api_fixture` and `QUIETER_LOCAL_MAIL_TRANSPORT=fixture`. It uses an in-memory receiver. The Worker validates the HTTPS URL and never contacts it.

If the ignored `.env.local` lacks `AGENT_WEBHOOK_ENCRYPTION_KEY`, generate a local key once. Run `vp run env:doctor` and restart `vp run dev:full` after the change.

```bash
printf '\nAGENT_WEBHOOK_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env.local
```

Subscribe with Bash and keep the returned signing secret in memory. Subscribing replaces the inbox's previous endpoint and clears pending events.

```bash
read -rp 'Local mailbox ID: ' mailbox_id
read -rsp 'Local agent key: ' agent_key
printf '\n'
subscription=$(
  printf 'Authorization: Bearer %s\n' "$agent_key" |
    curl --silent --show-error --fail --header @- \
      --header 'Quieter-Version: 2026-10' \
      --json "{\"mailboxId\":\"$mailbox_id\",\"url\":\"https://example.com/webhook\"}" \
      http://localhost:3000/api/agent-inboxes/subscribe
)
unset agent_key
```

Simulate a temporary failure. The command inserts a synthetic inbound message if the subscription has no pending event. It returns the timestamp, signature, and exact request body. Verify the signature without printing the secret.

```bash
result=$(vp exec node --env-file=.env.local scripts/local-worker-request.ts agent-webhook "$mailbox_id" 503)
printf '%s\n%s\n' "$subscription" "$result" | vp exec node --input-type=module -e '
  import { createHmac } from "node:crypto"
  import { readFileSync } from "node:fs"
  const [config, event] = readFileSync(0, "utf8").trim().split("\n").map(JSON.parse)
  const { timestamp, body, signature } = event.requests[0]
  const expected = createHmac("sha256", config.secret).update(timestamp + "." + body).digest("hex")
  console.log({ verified: signature === expected, eventId: JSON.parse(body).id, nextWakeAt: event.nextWakeAt })
'
unset subscription result
```

Expect `verified: true` and a retry time about 30 seconds ahead. Run `vp run dev:trigger agent-webhook "$mailbox_id" 204` before that time to see an empty request list. Run it again when due. Confirm the same event ID and a null next wake time. To remove the subscription, run `vp run dev:trigger agent-webhook "$mailbox_id" 410`.

## Access and delivery limits

Admins manage their own keys. Team owners can also inspect key metadata and inbox addresses across the team, turn off sending, revoke any key and retire any inbox. Only the issuer can turn on sending, create inboxes under that key or extend their lifetime in settings. Reading mail still requires an explicit mailbox grant.

Removing an issuer or taking away their last manager role revokes their keys and retires their inboxes, including any kept after an earlier revocation. A later promotion does not restore access. When the issuer leaves, their mailbox grant ends. If a retired inbox has no remaining owner, a team manager can assign one in **Mailboxes**. Transferred mailboxes retain their owners. Deleting a team clears custom reservations and removes team and request identifiers from hosted address reservations.

PostgreSQL enforces offboarding through `member_retire_agent_inboxes` and `user_retire_agent_inboxes`. The `member_release_agent_mailbox_ownership` trigger releases the departing issuer’s ownership and `organization_forget_agent_inboxes` scrubs reservations on team deletion. The application’s departure check allows this automatic handoff only for agent inboxes.

Review the membership and deletion triggers and the reservation constraint as contract migrations. A domain transfer can clear the address on a deleted custom inbox while preserving its creation count and operation ID. They do not rewrite existing memberships. The agent recipient budget index builds concurrently.

Managed includes 10 active keys and 10 active inboxes. Pro includes 50 of each. These limits cover all teams on the same bill. In a rolling 24-hour window those teams can create twice the inbox limit. Agent sends and human sends from hosted addresses share a 100-recipient limit in that window. The Agent inboxes page shows this usage and the recipients charged to each visible key. Usage includes hosted sends by people, so it can exceed the sum of those keys. Regular billing and suppression checks still apply. The sending switch controls only the agent. Humans with sending access can send from active inboxes. Expiry or retirement stops delivery, sending and agent access. Owners retain mail until deletion. Expired and retired inboxes leave All inboxes and background mail queries. People with a grant can still open them directly. Access changes become available once the inbox is inactive. The mailbox switcher shows up to 20 archives per team plus the current selection. Search by address to find an older archive. The mailbox list still includes metadata for every granted archive.

Hosted addresses stay reserved after deletion. Custom addresses stay reserved for the current domain claim. A team domain must support both inbound and outbound mail and have no catch-all mailbox when authorized or used to create an inbox.

Only the production maintenance Worker contacts webhook endpoints. Each subscription has its own scheduler. A wake delivers up to five events in sequence, stopping on the first failure. The global recovery sweep removes expired subscriptions and their queued notifications in batches. Monitor backlog overflow and exhausted retries in error reporting. Each endpoint can hold 100 pending events. Overflow skips new notifications and leaves the messages available in the inbox. Subsequent signed events carry the cumulative `skippedEvents` count for the subscription. Follow the [SDK recovery procedure](../packages/sdk/README.md) when it increases. The dispatcher retries network errors, 408, 425, 429 and server errors up to eight total attempts. A 410 response removes the subscription. Other permanent failures discard that notification.

With rollout set to `off`, the first deployment can run without a webhook key. In that case MCP omits the subscribe tool and HTTP rejects subscriptions. Agents can poll inbox search. Before enabling webhooks or moving to `prepare`, obtain approval to set [the SST secret](deployment.md#github-environment-contract) `AgentWebhookEncryptionKey`. Generate 32 random bytes and encode them as 64 hex digits. Setting the key enables custom-domain webhooks even while hosted addresses are off. Keep it configured once subscriptions exist. Both `prepare` and `active` require a valid key. The MCP and maintenance Workers use it to encrypt and decrypt endpoints and signing secrets. Use a separate key for local fixtures. For rotation, deploy the old and new keys as a comma-separated list to both Workers with the old key first. Switch the order after both can decrypt either key. The first key encrypts new subscriptions. Keep the old key until all older subscriptions have been replaced. Rotating the live sync secret leaves subscriptions intact.

## Release the shared domain

Only the protected production workflow may deploy these changes. Obtain explicit authorization before changing production variables, DNS, access or infrastructure. The production environment variable `QUIETER_AGENT_INBOX_ROLLOUT` controls the hosted domain. It defaults to `off`. Customer domains still use their own verified managed mail routes.

1. Apply the migrations in order through the protected workflow and deploy the compatible readers and writers before issuing keys. Check that no existing customer domain, mailbox, pending claim or cleanup task owns `agents.quieter.dev`. Keep that domain out of the team domain table.
2. Confirm that the deployment token can read the active `quieter.dev` zone and edit its DNS. Check for conflicting records at `agents.quieter.dev` and `bounce.agents.quieter.dev`. Confirm that the regional SES receipt rule set `quieter-mail` is active. The deployment reads the active set and never switches it.
3. Set `QUIETER_AGENT_INBOX_ROLLOUT=prepare` and dispatch the production workflow on `prod`. Inspect the SST plan. Expect an SES domain identity, three DNS-only DKIM CNAMEs, the bounce MX and SPF records, a DMARC policy, a custom MAIL FROM domain, the `quieter-agent-inboxes` receipt rule and the inbound MX. Leave the root domain, other subdomains and existing customer routes intact.
4. Check [regional endpoints](https://docs.aws.amazon.com/general/latest/gr/ses.html) and DNS propagation. In Frankfurt the inbound MX should point to `inbound-smtp.eu-central-1.amazonaws.com`. The bounce MX should point to `feedback-smtp.eu-central-1.amazonses.com`. In SES, confirm successful identity, DKIM and [custom MAIL FROM verification](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html). Outbound mail fails closed if the bounce MX is invalid.
5. Set the rollout to `active` and dispatch the production workflow again to refresh the web and MCP Worker bindings. During preview and deployment, SST uses the workflow's AWS role to call `ses:GetEmailIdentity` in the receipt region. It requires a verified sender, successful DKIM with signing enabled and a verified `bounce.agents.quieter.dev` MAIL FROM domain with `REJECT_MESSAGE` on MX failure. Keep the rollout at `prepare` while verification is pending. With separate authorization, use a paid team and a dedicated test recipient to verify address creation, delivery, a reply, attachment access, signing and delivery feedback.
6. Watch the first subscription on a controlled receiver. Check the signature against the raw body, confirm the event maps to the accepted message, return a temporary error once and verify that the same event ID arrives again. Confirm a successful response drains the queue.
7. Monitor the existing receipt queue backlog, dead letters, bounces, complaints and [outbound suppression](outbound-mail-feedback.md). This domain shares the managed SES account and feedback pipeline. A separate domain does not isolate account-level reputation.

To pause new hosted addresses, lifetime extensions and hosted sending, return to `prepare` and redeploy. Keep the DNS and receipt rule so active inboxes continue receiving mail. Check any retained web releases before treating the pause as complete. Do not switch to `off` after provisioning. That removes resources from the plan and conflicts with deletion protection. To stop one agent, revoke its key. To stop delivery to an inbox, retire it.

## Check mail updates after a release

The maintenance Worker uses [public fetch routing](https://developers.cloudflare.com/workers/configuration/compatibility-flags/#global-fetch-strictly-public) for webhook delivery. This applies to every global `fetch()` in that Worker. Signed mail events and scheduler wake requests still target `updates.quieter.email`. When mail dispatch is enabled, database notices also use `dispatch.quieter.email`. These hostnames belong to separate Workers with public custom domains. Keep their signature checks enabled. Durable Object and service bindings use their own transports.

Check the protected workflow's signed mail updates and dispatch probes. Those probes run outside the maintenance Worker. During the authorized smoke check, confirm a maintenance-triggered change reaches an open mailbox and check the Worker logs for failed event or wake requests. If requests receive a challenge or HTTP 403, inspect the hostname's edge rules before changing routing. Never bypass signature verification.
