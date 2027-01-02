# Check a self-hosted release

Run these checks from outside your network after deploying or restoring a release. You need the public hostnames and the full commit SHA from the approved deployment. The checks use anonymous HTTPS GET requests. They never follow redirects, sign in, send mail or submit billing events.

## Run the checks

From the repository root, [install the development tools and dependencies](development.md). Replace the example hosts and SHA with your own. Choose **one** command for the installed profile.

```sh
BUILD=0123456789abcdef0123456789abcdef01234567

vp run self-host:smoke --profile web --domain mail.example.org --build "$BUILD"

vp run self-host:smoke --profile gmail --domain mail.example.org --build "$BUILD"

vp run self-host:smoke --profile gmail-live --domain mail.example.org --build "$BUILD" \
  --live-domain push.example.org

vp run self-host:smoke --profile managed --domain mail.example.org --build "$BUILD" \
  --api-domain api.example.org --live-domain live.example.org

vp run self-host:smoke --profile business --domain mail.example.org --build "$BUILD" \
  --api-domain api.example.org --live-domain live.example.org --gmail-domain push.example.org
```

Use a distinct hostname for each service. In `gmail-live`, the live Worker also accepts Google push. In `business`, `--live-domain` serves managed updates and `--gmail-domain` handles Gmail.

Each request has a 15-second timeout. The command prints one result per check and exits nonzero on any failure. The [protected deploy job](../.github/workflows/self-host.yml) runs the same [script](../scripts/self-host-smoke.ts) with `--release`. It reads the approved hostnames and commit from the deployment configuration and retries failed requests up to 12 times at 10-second intervals while the publication propagates. A failed check stops the job before the step that enables managed dispatch. It does not undo a publication or reverse migrations.

## Investigate a failure

Check DNS resolution, certificate validity and Cloudflare custom domain assignments first. A redirect or a challenge page from an access gateway fails the checks. Inspect the rule for the affected endpoint before changing access controls.

| Check | Expected response | Where to look |
| --- | --- | --- |
| Web build and database | `/api/health` returns 200 with `healthy: true` and the requested `buildId`. | A different SHA can indicate a stale Worker or the wrong domain. For 503, check Hyperdrive, database TLS, the selected database and the runtime role's read access to the organization table. A successful database read is cached for up to 30 seconds. |
| Sign-in page | `/auth` returns HTML with a successful sign-in route. | Check the app Worker, sign-in origin and redirects. The browser renders the sign-in button after loading the page. |
| Mail API | `/openapi.json` returns the OpenAPI document with the send operation. | Check the API Worker domain and any proxy or cache serving an old document. |
| Live updates | `/mail/live` returns 426 on each enabled live host. | The Worker requires a WebSocket upgrade. Check the Worker assignment and linked live signing secret. |
| Billing webhook | `/api/auth/polar/webhooks` returns 405 with `Allow: POST`. | The Worker rejects GET after checking billing configuration. For 404 or 503, verify the business profile, Polar settings and webhook secret binding. |

Record the failed check, UTC time, expected SHA and HTTP status. Keep response bodies, headers, signed URLs and credentials out of issue reports. If a release remains unhealthy, follow the [rollback guide](self-hosting-rollback.md).

## Verify the user experience

A passing check confirms public routing and the web build. It cannot confirm OAuth permissions, account access, background delivery or payment processing. Use dedicated test accounts and a test domain for the checks below. Mail and sandbox billing can trigger provider charges.

- [Web](self-hosting-deployment.md) — Sign in with an allowed Google account and verify the private installation denies an unlisted account.
- [Gmail](self-hosting-gmail.md) — Connect a test mailbox and verify synchronization. For live updates, confirm push delivery and watch renewal.
- [Managed mail](self-hosting-managed.md) — Check inbound routing, dispatch, sending, attachments and optional IMAP. The public probes do not submit dispatch requests or use mailbox credentials.
- [Business](self-hosting-business.md) — Verify both mail paths, sandbox signup, checkout, signed webhook delivery and entitlement changes.
