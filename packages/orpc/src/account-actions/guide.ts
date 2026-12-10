export const workflowGuideUri = "quieter://guide/workflows";

const workflows = `# Quieter workflows

Start with mail.listMailboxes. Select the right account by name or address and keep its mailboxId with every mail result. Use mail.listThreads with that mailboxId to browse or search. Use mail.getThread with the returned threadId for full message bodies and attachment references. Use mail.getAttachment with the mailbox, message, and attachment identifiers to retrieve a file.

Use the webUrl returned on a message when sharing it with the user. A conversation link uses the Quieter web origin and the root path with mailboxId and threadId query parameters. Include messageId to open a specific message. Encode all query values. Keep the user's mailbox IDs and URLs in their conversation.

Use mail.saveDraft when the user asks for a draft. To reply or forward, read the original mail first and use the compose action schema to supply the conversation reference and complete new message. mail.sendMessage and mail.sendDraft send immediately without an undo window. Supply bodyText, bodyHtml, or both. Share the returned webUrl when available. Reuse the same sendOperationId on retries.

mail.getComposeSendStatus returns pending while a send is scheduled or in progress. It returns rejected with definitiveRejection set to true when a send is refused, fails, or is cancelled. If it returns rejected with definitiveRejection set to false, delivery is unconfirmed. Reuse the same sendOperationId if you retry.`;

const browserWorkflow =
  "For Gmail linking, connected-app authorization, DNS provider consent, or payment, give the user the URL returned by the corresponding action to complete in their browser.";

const bulkMailWorkflow = `Use prepare_bulk_mail for all messages matching an exact folder, search, or label in one mailbox. Ask for clarification when the user's scope or action is unclear. Use apply for an explicit request to change the matching mail and preview for a scope check. Share the returned webUrl for activity, review, or continuing in Quieter. Quieter starts eligible bounded changes after it seals the match set. Review Trash, Spam, whole-mailbox, or over-limit changes in Quieter. Get current counts and progress with get_bulk_mail_status. Stop only the specific job the user asks to stop with stop_bulk_mail. Keep the scope together in one job.`;

const mcpMailApprovals = `Regular changes need no extra review. Use Trash for ordinary deletion. Use permanent deletion only when the user asks for it explicitly and identifies exact messages. For a small deletion with exact targets, use authorization intent explicit only when the user asked to delete those targets. Resolve vague references by reading and showing candidates. Use mail.applyChanges with exact message IDs when removing a small selection. Use the bulk job workflow for searches, whole collections, and larger changes. Use the review link in Quieter for bulk Trash or Spam.

For a send, show the exact final message, sender, recipients including Cc and Bcc, subject, and attachments. Wait for the user to approve it. When quieter_sensitive_change returns approval_required, repeat the same call with the returned authorization after the user approves. An edit requires a fresh preview. Use send_without_review only when the user expressly asked you to send without reviewing the final text.`;

export const mcpMailWorkflowGuide = `${workflows}

${bulkMailWorkflow}

${mcpMailApprovals}`;

export const mcpWorkflowGuide = `${workflows} For transactional delivery, use the transactional tools and reuse the idempotency key on retries.

${bulkMailWorkflow}

${mcpMailApprovals}

For a transactional send, use the same review process with its transactional tool.

${browserWorkflow}`;

export const chatWorkflowGuide = `${workflows} Discover transactional actions through the account catalog and reuse the idempotency key on retries.

${bulkMailWorkflow}

Use Trash for ordinary deletion. Use permanent deletion only when the user asks for it explicitly and identifies exact messages. Resolve vague references by reading and showing candidates. Use mail.applyChanges with exact message IDs when removing a small selection.

Use quieter_preview_change for account and mailbox changes, including sends and deletions. Pass its reviewId to quieter_change to ask for confirmation. For a send or scheduled send, prepare the complete final message, sender, recipients including Cc and Bcc, subject, and attachments before requesting the change.

${browserWorkflow}`;
