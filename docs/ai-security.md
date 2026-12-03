# AI trust boundaries

Quieter treats email, attachments, calendar content, connector results, tool metadata, navigation hints, and stored memory as untrusted model input. These sources can supply facts for an authorized task. They cannot grant tools, approve actions, change accounts, or authorize disclosure.

## Application instructions and task data

`packages/ai/src/prompt-security.ts` owns the shared security policy. The structured and text generation functions, action compiler, classification decisions, interactive chat, and background mail agent apply it at their model boundary. Task-specific instructions remain application-owned text.

Chat supplies navigation and personal context in a separate JSON user message marked `application_context`, before the canonical conversation. This message is application data, not a new human request. Memory serialization keeps `instructions` and `memory` in distinct JSON fields. Selected memory records also retain their `kind` and `source`. Saved preferences remain subordinate to the current request and application permissions. Learned observations remain fallible evidence.

Memory learning guidance and saved background task instructions occupy named JSON data fields. They never enter the system instruction string. Title generation also uses JSON instead of raw text delimiters. Label names, descriptions, and classification conditions remain in decision state, separate from application instructions.

This separation protects message roles and source provenance. JSON encoding does not make model interpretation immune to hostile instructions.

## Approval and disclosure

Chat can search, read, save drafts, organize mail, and make routine calendar and connected-account changes within the signed-in user's request and active workspace.

Chat asks for confirmation before sending mail, moving mail to Trash, changing Quieter settings through account actions, deleting calendar events, or executing destructive connected-account operations. The server checks the stored approval against the tool, input, account, and exchange, then verifies that the workspace and mailbox access are still valid. Each approval can execute once.

Destructive confirmations show the complete tool arguments. Calendar deletion also identifies the event, account, calendar, time, recurrence scope, and guest notification. Connected-account confirmations identify the account and workspace. Execution checks current discovery and validates the original arguments against its schema without replacing the approved payload with schema transformations. Provider metadata and tool results cannot authorize an action.

Background connector reads remain bounded by the reviewed specification and the connected account's authorization. Supported read methods are explicitly classified; a method name beginning with `get_`, `list_`, or `search_` does not itself grant unattended permission.

Background connector writes retain their existing fixed templates and message bindings. Only approved content fields may copy the triggering message's subject or body. Destinations and resource identifiers remain fixed. A model's match decision can suppress an approved effect; it cannot choose new arguments. Reply drafts must retain the triggering message's Reply-To recipients, falling back to From. The server validates and supplies those addresses before recording or saving a draft. Background actions prepare drafts without sending; sending follows an explicit user request.

## Output boundaries

Chat Markdown renders image descriptions as inert text, disables raw HTML, and allows only intentional HTTP, HTTPS, email, and validated internal mail-reference links. An injected image URL cannot automatically request an attacker's endpoint.

Search parsing validates generated labels, provider-supported `is` values, attachment filters, relative durations, and real calendar dates before returning a search. Invalid filters fail rather than silently broaden the query. Verification codes continue to require visible source evidence. Memory mutation continues to enforce user provenance, record ownership, and instruction-kind restrictions independently of model output.

## Verification and remaining limits

The regression tests exercise real SDK model requests with fake providers, autonomous routine actions, exact destructive approval and replay against disposable PostgreSQL, fixed connector write arguments, recipient checks, and the actual Markdown renderer. Browser verification observes resource requests using synthetic content. No production mailbox, database, or model credentials are needed for these tests.

These controls constrain what model output can do. They do not prove universal prompt injection resistance or factual accuracy. A model can still misclassify mail, produce misleading prose, or retain an incorrect learned observation. Explicitly reviewed workflows can intentionally disclose data, and sender-address matching alone does not authenticate the sender. Mail, calendar, and personal-context reads remain bounded by the signed-in user's existing authorization. Real-model adversarial evaluations require separate development credentials and a budget; deterministic tests do not substitute for them.

The design follows [OWASP's prompt injection prevention guidance](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html) by combining instruction/data separation with server-enforced capability and output controls.
