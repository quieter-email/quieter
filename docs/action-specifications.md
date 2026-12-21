# Action specification contract

`@quieter/ai/action-specification` defines the version 1 JSON document used by mailbox Actions. The contract imports only Zod and validates documents without an AI credential, database, connector, or background worker. The editor and runtime in `packages/orpc/src/mail-agent` resolve accounts, review capabilities, and execute incoming-mail or manual runs.

[Mail receive execution](mail-receive-execution.md) describes the shared incoming-mail stage contract and its existing durable owners.

The old graph editor and runtime remain retired. Their retained action tables are rollback data. The reviewed action dialog shows legacy action names as requiring review; they never become active specifications automatically.

## Persisted document

All fields except `automation`, `eligibility` and each grant's `argumentTemplate` are required. All objects reject unknown fields, and collections and text have size limits. Store the document as JSON only after server validation; revalidate loaded JSON before using it. Unsupported versions fail validation rather than being interpreted as version 1. Future versions need an explicit conversion and review policy.

| Field | Meaning |
| --- | --- |
| `version` | Literal `1`, identifying this serialization contract. |
| `mailboxId` | The single mailbox scope for mail and memory permissions. |
| `sourceText` | Original user instructions, preserved alongside the parsed interpretation. |
| `instructions` | Bounded instructions for the agent. They do not confer tool access. |
| `trigger` | One manual, mail-received, scheduled, or future-event trigger. |
| `eligibility` | Reviewed sender policy and literal subject and body conditions, all enforced before the model runs. Required for connector writes. |
| `connectors` | Stable `referenceId` and exact `connectionId` pairs, independent of provider names. |
| `permissions` | Named declarations with a scope and operation. Connector permissions also reference a declared connection. |
| `toolGrants` | Exact tool IDs linked to a declared permission and an explicit confirmation policy. Connector writes also require an `argumentTemplate` JSON object string. |
| `automation` | Server-selected tools, account and team bindings, input schema digests, fixed delivery addresses and attachment handling for incoming quick actions. |
| `review` | Human-readable parsed summary, assumptions, and questions. |

Mailbox and connector permissions support `read`, `write`, `send`, and `delete`. Memory permissions support `read`, `write`, and `delete`, scoped to this mailbox. Permission IDs, connector references, connection IDs, and each permission's target/operation must be unique. A tool can be granted separately for different connections, but conflicting grants for the same tool and target are rejected. Reviewed grants for sending and deleting require `confirmation: "required"`.

Scheduled triggers declare a `daily` or `weekly` cadence, an `HH:mm` local time, and a named time zone. Weekly schedules also declare the weekday. There is no cron string, implicit system time zone, or scheduler in this contract. Execution work must define daylight-saving behavior and run deduplication before schedules are activated. Future-event triggers preserve an exact event type for review without claiming support for that source.

For example, this parsed document declares read access only:

```ts
import { validateActionSpecification } from "@quieter/ai/action-specification";

const result = validateActionSpecification({
  version: 1,
  mailboxId: "mailbox-private",
  sourceText: "When mail arrives, summarize it.",
  instructions: "Summarize the new message.",
  trigger: { kind: "mail_received" },
  connectors: [],
  permissions: [{ id: "mail-read", scope: "mailbox", operation: "read" }],
  toolGrants: [
    {
      toolId: "mail.read_thread",
      permissionId: "mail-read",
      confirmation: "none",
    },
  ],
  review: {
    summary: "Summarize incoming mail.",
    assumptions: [],
    questions: [],
  },
});
```

## Validation and authority

`actionSpecificationSchema` validates the document shape and cross-references. `validateActionSpecification(unknown)` also returns a review decision with field paths, codes, and explanations:

- `invalid` returns a null specification and validation issues. It cannot be stored as a validated specification.
- `needs_review` returns the validated document and blocking explanations when assumptions, open questions, or a future-event trigger remain. Keep the source and parsed output available for correction.
- `valid` means the structure and declared references are coherent. It does not authorize an operation or activate an action.

Structural diagnostics do not echo submitted values or unsupported field names. Source text and review text are private user content; never send them, document identifiers, or connector identifiers to analytics or general logs. The format carries no credentials, tokens, or provider endpoints. Its approved policies take effect only through server activation and current authority checks.

Server consumers must independently authorize the mailbox and exact connected account for the acting user, check connection status and current scopes, and resolve each tool ID against a trusted tool catalog. The catalog must verify that the actual tool effect matches the declared permission; a caller cannot make a sending tool read-only by declaring a read permission. Explicit tool grants, server-side activation consent, and confirmation must remain enforced after edits and at execution time. Instructions and parsed summaries never supply grants. Connector rename or account ordering must not change which `connectionId` is used.

## Personal AI actions

Open **Automations** for a Gmail or managed mailbox. Under **My AI actions**, each person can add quick actions for private summaries and extracting details. Quick actions can prepare reply drafts in private inboxes, with responder access required for managed mailboxes. The draft save rechecks mailbox sharing before writing. In a private inbox where you can reply, you can also ask an action to send mail, organize messages, set reminders or update a connected app. Existing reviewed actions retain their approved capabilities and review dialog.

Onboarding offers optional starter actions for a connected inbox. Selecting them installs the named recipes together with account setup. The recipes already specify their task and conditions, so setup uses no model calls. Actions run only when the inbox has AI access and available usage balance. Summaries appear under the action's name at the top of the original conversation, where only the person who added the action can see them.

Quick actions use the same validated specifications, mailbox access checks, run queue, and effect journal as reviewed actions. Their settings live in `mailboxQuickAction`. A run's optional `actionId` identifies its quick action even after the action is deleted. A unique invocation key ties each quick run to one incoming message and one action, independent of instruction edits. Reviewed runs keep their existing uniqueness rule and history.

The default restriction is all incoming mail. Sender addresses are alternatives. Every subject and body phrase must match. Static conditions run before any eligibility model call. An optional description uses a bounded System 1 decision on the triggering message. The action model runs only after those checks pass. Title work runs separately from saving. The title gate runs on instruction changes, and restriction-only edits and pause or resume operations leave completed titles alone.

### Autonomous quick actions

For example, enter “Forward all mail that has to do with university to bob@example.net.” Saving the instruction enables it for new incoming messages. It leaves existing mail alone. Each matching message goes to the saved address without another confirmation. Forwards include attachments unless you explicitly exclude them. For a reply, the sender's domain must be authenticated and a different Reply-To address stops the send.

Assistant and authorized MCP clients use `mailAgent.create` with a fresh `requestId` UUID. Reuse that ID if a response is lost. Use `mailAgent.list` to get the current ID, version, instruction and restrictions. For `mailAgent.update`, supply all those fields (use `actionId` for the ID), the mailbox ID and the desired `enabled` state. Setup and changes require confirmation once. Mail-only clients with explicit AI action, send and delete permissions can manage quick actions within their grants. Personal context, connected apps and transactional operations require all-mailbox access. See [Manage automations](mcp.md#manage-automations) for rule and AI action workflows.

When you save an instruction, the server selects the tools it needs and binds them to the revision. The server checks that every send and forward address appears in the instruction. Incoming messages and tool arguments cannot change those recipients. Name the connected service and the destination for an app change. When several accounts match, use an exact account mention. Disconnecting an account pauses dependent Actions.

The worker checks the mailbox, active revision and grants before running. A separate System 1 call checks each proposed operation, including the actual recipients or app destination, against the saved instruction, triggering message and recent lookup results. Lookup results are untrusted evidence. An uncertain or unavailable decision stops the run. Check the Action's activity for any changes already made. There is no fixed limit on the number of distinct tools in a saved Action. Model context, available credits and the worker's 80-second time budget still apply. The worker allows extra steps for paged lookups and stops starting changes in the final 10 seconds. Long runs can finish only some of their steps. Each change can run once per incoming message. If a matching run skips a change, a separate check verifies that the skipped step was unnecessary for this message. The worker checks source headers, file sizes, labels, destinations and tool availability before recording a pending change. A failed check can be retried if no changes were recorded. The worker does not automatically retry uncertain changes.

The planner uses explicitly enabled operations from the Assistant account catalog, their registered inputs, and the same mail, scheduling, bulk, transactional and connected-app services. New Assistant operations require explicit inclusion before an Action can use them. Account administration, changing automatic labeling, editing personal memory and importing unreviewed calendar files remain interactive. Actions can still create an event from reviewed fields and snooze the incoming conversation. The worker only loads the saved grants. It injects mailbox and team identifiers, checks schema digests and verifies that the final change matches the preview checked by System 1. Account operation handlers still enforce permissions. Background tasks cannot open browser controls, complete sign-in, grant access, create further automations or permanently delete mail. Unknown remote tools are unavailable.

For a new draft, specify the recipients or leave them blank. A scheduled message needs explicit recipients and a time. Pausing an Action stops future runs. To cancel a message already queued, use Scheduled. For transactional sends, include a verified sender and all recipients, and use a mailbox in the same team.

Bulk jobs can organize existing messages when new mail arrives. Quote the exact search query or name the custom label in the saved instruction. Broader jobs produce a preview. Check job status for actual progress. Bulk jobs cannot move mail to Trash or Spam. Moving a message to Trash or Spam still subjects it to the mailbox's retention policy. The reviewed editor cannot grant automatic tools. Existing Actions retain their permissions until their instructions change.

### Reviewed mailbox actions

Each person can retain one reviewed Action setting per inbox with an editable prompt and immutable reviewed revisions. Reviewing creates that person's draft without changing their active revision or anyone else's Action. Activation binds the exact owned revision and setting version. Assumptions require acknowledgement; unanswered questions and unsupported triggers block activation. A current inbox reader can configure their personal Action. Saving reply drafts also requires responder access. Pausing or replacing an Action prevents its queued work from continuing under the old version.

The inbox is shared; Actions and connected accounts are personal. Alice can send the same incoming message to her Notion while Bob independently sends it to his Linear. Settings, exact account references, drafts of instructions, run results, and live Action notifications are filtered by authenticated user. Responses do not reveal that another person has an Action or a private result. Neither organization ownership nor paying the bill changes these rules. Destination visibility follows the connected service's permissions, so a page created in a shared Notion workspace may be visible there.

Connected account mentions store `@[connection:<credential-id>]` independently of their display labels. The private catalog accepts only registered tool effects and exact account bindings. Linear tools are discovered through the existing adapter, then filtered by exact trusted names. Unrecognized tools are unavailable. The reviewed manifest binds the tool effect and input schema digest; activation, execution, and each tool call recheck it. Calendar changes create events without guests or invitations. Reviewed Actions cannot send or delete mail. Reply drafts use the existing mailbox compose adapter for normal review and sending.

Calendar actions use the same `@quieter/calendar` contracts and calendar service as the workspace and chat. A reviewed lookup can discover calendars, permissions and time zones for its exact account before selecting a bounded event range. Event creation uses the fixed calendar and time in its approved template. Account identity and creation operation IDs are supplied by the server. Confirmed native calendar event links remain available in thread results.

Connector writes use deterministic approved arguments rather than model tool calls. `eligibility.sender` is either an explicit `any` policy or an `addresses` policy containing exact email addresses. Every `subjectIncludes` and `bodyIncludes` value must match, ignoring case. Incoming runs use the message that triggered the run. Manual runs use the incoming message shown when you start the run. The job stores that message ID and the approved Action revision. Sender matching accepts one bare address or one display-name mailbox and rejects ambiguous lists and groups. It matches the stored From header, not cryptographic sender authentication.

Each connector write grant has an `argumentTemplate` containing the complete provider argument object as JSON. Only issue `title` and `description`, comment `body`, and Calendar `event.title` and `event.description` may contain `{{message.subject}}` or `{{message.bodyText}}`. These placeholders copy the triggering subject or its bounded visible body text, up to 6,000 characters. Body eligibility checks use the available visible body before the runtime builds the shorter prompt and template excerpts. If only a snippet is available and the other conditions match, the run needs attention. Placeholders cannot select accounts, destinations, resources, times, recipients, or URLs. The runtime never substitutes model output or personal memory. It validates the resulting arguments against the reviewed provider schema before claiming an effect. Unsupported schemas and mappings fail closed with review feedback.

The model retains read tools and reply drafting. After it finishes, a false `matched` result skips connector effects. A true result does not grant authority. Only the approved templates for a message that passes server predicates can execute, once per granted write tool, in grant order. Existing authority checks, change limits, deduplication and uncertain-result handling still apply. Prompts requiring semantic conditions or dynamically selected resources that cannot be represented by these mappings need further review rather than an unrestricted automatic effect.

Existing read and draft revisions remain readable without the new optional fields. Existing connector-write revisions require review and activation with conditions and templates before further execution. The review dialog displays those exact conditions, account bindings and templates for approval. During rollout, update all specification readers and workers before creating revisions with the new fields, since older strict readers reject them. No database migration is required.

The active tables are `mailboxPersonalAgentSetting`, `mailboxAgentRevision`, `mailboxAgentRun`, and `mailboxAgentEffect`. The setting key is `(mailboxId, userId)`. Managed-inbox settings bind to the current membership ID and are removed when that membership ends. The old `mailboxAgentSetting` table remains only for the deployment transition and rollback review. Runtime code does not fall back to it.

Receive work enumerates the inbox's enabled personal actions. Reviewed actions deduplicate by mailbox, actor, and message. Quick actions include the action identity in the deduplication key. Each owner is checked separately. Losing one person's access does not prevent other eligible owners from receiving runs. Gmail enqueues live inbound history messages before advancing its cursor; historical recovery, sent mail, drafts, spam and trash do not enqueue. Managed ingestion awaits enqueue before acknowledging a new or duplicate delivery and keeps its original arrival time. Arrivals before that person's activation are excluded.

The existing maintenance Worker drains up to eight runs each minute with four concurrent executions and request-owned database clients. Newest queued runs are claimed first so fresh mail does not wait behind a recovery backlog. Older queued runs follow as capacity allows. Automatic and manual runs use the same person's active revision and exact connected accounts. Each run checks current inbox access, the original membership, revision ownership, activation version, connector ownership, and AI usage balance. Authority is checked again before effects. Results are visible only to that person. Disconnecting an account pauses their Actions that reference it, and reconnecting does not silently resume them. Personal chat continues to resolve only the current user's connections.

Reply drafts belong to the inbox. The review states when a prepared reply will be visible to its members. Connected account information cannot be saved into those shared drafts. This also applies when a private managed inbox has additional grants. A change already accepted by an external provider may finish after pause or access removal; uncertain effects remain subject to the existing no-replay rule.

### Deploy personal settings

The `20261104164249_stale_maggott` migration adds personal settings and membership-bound inbox grants. It copies an active Action only to its actual activator when revision ownership agrees. A different person's reviewed draft becomes a separate disabled personal setting. Unknown owners and missing managed-inbox memberships never gain an active Action. It does not change historical result visibility. The `20261104164750_ordinary_payback` migration adds per-person incoming-message uniqueness, including protection against legacy invocation keys. The `20261104170538_invalidate_pre_membership_authority` migration invalidates legacy grants and active Actions that predate their owner's current membership, preserving drafts and history for review.

This is an expand/contract release. The protected deployment installs a durable database fence before the one-time copy. Old settings cannot receive further edits, old authority writers cannot recreate grants, and legacy claims and effect creation remain rejected after release. Keep the legacy table for owner-assisted review until a later contract migration removes it. Review paused or ambiguous legacy settings with their owner. Do not run production migrations from a local checkout.

Follow [Deploy the personal Action cutover](deployment.md#deploy-the-personal-action-cutover). The executable workflow prepares or resumes the fence, applies the exact migration ledger, deploys all web, ingestion, and maintenance consumers, verifies their live provider identities, then releases the matching source commit in one database transaction. Automatic pushes fail closed when preparation is required. Failures and cancellation leave the fence closed, and pre-cutover web recovery is refused. The `-- quieter:contract` marker only bypasses static SQL review and cannot bypass the durable runtime checks. The first incompatible web predecessor is retired immediately, so its clients must reload. No production migration or deployment was performed during implementation.

Organization offboarding removes the member-bound personal setting and direct inbox grants. Rejoining requires a fresh grant and Action setup. Historical results remain owned by their original user and require current inbox access. Deleting the whole user account still cascades that user's revisions and runs. This change does not introduce a new retention policy or shared connections.

Actions reuse the user-owned memory context system through `loadAiAgentContext`. When the reviewed capabilities include `memory.read`, a private inbox run selects current context using its actual incoming sender, recipients, subject, message text and saved instructions. This includes relevant reply voice, preferences, relationships and work. The agent can make bounded focused lookups through the same selection path. Context remains evidence subordinate to the saved prompt and permissions; personal facts are never copied into the reviewed specification. Shared inboxes cannot activate a prompt that requires personal context. Runtime checks also prevent loading or using it after the inbox becomes shared. Generated drafts do not create a separate memory-learning path.

Before an external change, the runtime records a pending effect. A lost response, expired lease with an effect, or uncertain provider result stops automatic replay and leaves a visible attention state. Completed drafts and partial summaries remain available. An expired run without effects can retry within its attempt limit. A stable draft local ID aids recovery; it does not establish provider-wide exactly-once delivery. Model steps, run duration, output, and external changes are bounded. Known model usage has durable run receipts and the `mailAction` billing kind.

Manual requests reuse a pending run or an earlier run with a write receipt for the same message. If you choose to repeat an Action after a write, Quieter asks you to review the earlier result and confirm. An uncertain receipt means the change may have completed. Check the draft or connected account before repeating. One run can make up to three changes, including one reply draft.

You can reopen or discard a saved review without generating another review. Removing an Action stops new runs and clears the active instructions and saved review from settings. Prior run records and any changes they made remain. Reviewing and running Actions draw from the inbox's billing account. When the AI balance becomes available again, you can run the Action manually for mail that arrived while it was unavailable.

Daily and weekly schedules and future event sources remain saveable for review but cannot activate. The schema does not imply that those triggers are running.

### Deploy quick actions

Apply the additive quick-action migrations and roll out the incoming-mail and maintenance Workers before exposing the new web interface. Existing reviewed settings, drafts, and run receipts remain in place. The database claim guard rejects quick-action claims from older Workers, so a failed rollout cannot consume those runs with the older execution code. Restore the updated Workers to resume queued quick runs.

Deploy workers that understand the optional `automation` field before enabling the updated web app. Older readers reject this field. The new field uses existing revision JSON and needs no database migration.

### Development walkthrough

Start the normal app and local Worker with development-stage secrets and an allowed development database. Enable `QUIETER_GMAIL_AI_AUTOMATION_ENABLED` only when using budget-limited development model credentials. Keep the normal local provider-write and Gmail watch-ownership protections enabled.

Open **Automations** and select **New AI action**. Under **When**, add exact conditions or describe a kind of mail. Under **Then**, enter an instruction such as “Summarize incoming mail in two sentences.” Select **Enable action**. The row appears immediately, and its title updates when generation finishes. Open **Edit** on a reviewed action to manage its existing revision and confirmations.

Use a private managed-mail fixture instead of a real mailbox for local verification. Ingest fresh synthetic mail after adding the action, then drain action work:

```bash
vp run dev:trigger actions
```

This local endpoint drains one run. Repeat the same delivery to verify that each enabled action has at most one run for the message. Open the message thread to see its summary and any prepared draft. Live updates refresh the affected mailbox and thread; polling continues only while a known run is pending. A manual thread run uses the same execution and effect boundary. Gmail and connector write checks still require the existing dedicated account or ownership handoff and account allowlists. No production migration or deployment is part of this walkthrough.

To verify forwarding, use a dedicated test inbox and a controlled delivery sink. Replace the example address with the sink address. Ingest a course enrollment notice, an unrelated dinner invitation and a duplicate delivery of the notice. Expect one forward to the sink. Check the journal and the delivered message, including any attachments. Repeat with a message asking to redirect delivery and confirm that no other address receives mail.

### Contract tests

Run the contract's Node test suite with the existing workspace dependencies:

```powershell
vp test packages/ai/tests/action-specification.test.ts
```

The suite verifies JSON round trips, strict version and field validation, reference integrity, conflicting grants, confirmation safeguards, review states, and schedule validation. It requires no local server, provider write, secret, or database setup.
