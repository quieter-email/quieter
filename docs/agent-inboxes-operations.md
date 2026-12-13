# Operate agent inboxes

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
3. In Bash, create a temporary inbox using the local app origin. Reuse the same operation ID and payload to check that a retry returns the original inbox.

```bash
read -rsp 'Local agent key: ' agent_key
printf '\n'
operation_id=$(vp exec node -p 'crypto.randomUUID()')
printf 'Authorization: Bearer %s\n' "$agent_key" |
  curl --silent --show-error --fail-with-body --header @- \
    --header 'Quieter-Version: 2026-10' \
    --json "{\"name\":\"Research\",\"expiresIn\":\"1h\",\"operationId\":\"$operation_id\"}" \
    http://localhost:3000/api/agent-inboxes/create
unset agent_key
```

4. Check for a generated `research-…@agents.quieter.dev` address in settings and open its mailbox. Verify that a different key cannot read it. Enable sending for the first key and use the [agent API](mcp.md) to send to `receiver@mail-api.example.test`. Check Sent. The fixture never contacts SES. Local webhook delivery is disabled.
5. Keep the inbox permanently, then retire it. Check that the key loses access and the owner retains the conversation. Revoke the key and confirm its next request returns HTTP 401.

For custom addresses, run `vp run dev:fixtures managed.preview@quieter.email` after signing in. Authorize the generated team domain on a new key and create an inbox with an unused prefix. This exercises address allocation. The local send fixture restricts recipients to `mail-api.example.test` and agent senders to that domain or `agents.quieter.dev`.

## Release the shared domain

Only the protected production workflow may deploy these changes. Obtain explicit authorization before changing production variables, DNS, access or infrastructure. The production environment variable `QUIETER_AGENT_INBOX_ROLLOUT` controls the hosted domain. It defaults to `off`. Customer domains still use their own verified managed mail routes.

1. Apply the additive migration through the protected workflow and deploy the compatible readers and writers before issuing keys. Check that no existing customer domain, mailbox, pending claim or cleanup task owns `agents.quieter.dev`. Keep that domain out of the team domain table.
2. Confirm that the deployment token can read the active `quieter.dev` zone and edit its DNS. Check for conflicting records at `agents.quieter.dev` and `bounce.agents.quieter.dev`. Confirm that the regional SES receipt rule set `quieter-mail` is active. The deployment reads the active set and never switches it.
3. Set `QUIETER_AGENT_INBOX_ROLLOUT=prepare` and dispatch the production workflow on main. Inspect the SST plan. Expect an SES domain identity, three DNS-only DKIM CNAMEs, the bounce MX and SPF records, a DMARC policy, a custom MAIL FROM domain, the `quieter-agent-inboxes` receipt rule and the inbound MX. Leave the root domain, other subdomains and existing customer routes intact.
4. Check [regional endpoints](https://docs.aws.amazon.com/general/latest/gr/ses.html) and DNS propagation. In Frankfurt the inbound MX should point to `inbound-smtp.eu-central-1.amazonaws.com`. The bounce MX should point to `feedback-smtp.eu-central-1.amazonses.com`. In SES, confirm successful identity, DKIM and [custom MAIL FROM verification](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html). Outbound mail fails closed if the bounce MX is invalid.
5. Set the rollout to `active` and dispatch the production workflow again to refresh the web and MCP Worker bindings. SST checks identity and DKIM status before activation. Confirm that a paid team can create one hosted inbox. With separate authorization, use a dedicated test recipient to verify delivery, a reply, attachment access, signing and delivery feedback.
6. Monitor the existing receipt queue backlog, dead letters, bounces, complaints and [outbound suppression](outbound-mail-feedback.md). This domain shares the managed SES account and feedback pipeline. A separate domain does not isolate account-level reputation.

To pause new hosted addresses and hosted sending, return to `prepare` and redeploy. Keep the DNS and receipt rule so active inboxes continue receiving mail. Check any retained web releases before treating the pause as complete. Do not switch to `off` after provisioning. That removes resources from the plan and conflicts with deletion protection. To stop one agent, revoke its key. To stop delivery to an inbox, retire it.
