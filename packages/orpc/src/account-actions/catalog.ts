import { call, getRouter, isProcedure, ORPCError, unlazy } from "@orpc/server";
import type { UnlaziedRouter } from "@orpc/server";
import { z } from "zod";

import type { OrpcContext } from "../context";
import type { AppRouter } from "../routers";

export type ActionPolicy =
  | "automation"
  | "read"
  | "write"
  | "delete"
  | "bulk_delete"
  | "send"
  | "mail_change";
export type ActionSpec =
  | readonly [policy: ActionPolicy, description: string]
  | "internal";

type Actions = {
  [Domain in keyof AppRouter]: Record<
    keyof UnlaziedRouter<AppRouter>[Domain],
    ActionSpec
  >;
};

export const orpcActions = {
  accountPreferences: {
    get: [
      "read",
      "Read workspace, undo send, time format and week start preferences.",
    ],
    update: [
      "write",
      "Change the default workspace, workspace shortcut, undo send, time format or first day of the week.",
    ],
  },
  agentInboxes: {
    claim: "internal",
    create: [
      "automation",
      "Create a temporary or permanent agent inbox under a key you issued. Use its credentialId and a fresh operationId UUID. Omit domain for a generated address or choose an allowed domain for an exact name. Omit expiresIn for permanent.",
    ],
    issue: "internal",
    overview: [
      "read",
      "List team agent keys, authorized domains, agent inboxes and usage. Owners can oversee other keys without reading their mail. Pages start at zero.",
    ],
    provision: [
      "automation",
      "Create a receive-only agent key. Use a fresh operationId UUID. Use the returned credentialId immediately to create inboxes. Share webUrl for the issuer to collect the secret once in Settings.",
    ],
    retire: [
      "automation",
      "Permanently retire an active agent inbox. Stop delivery and agent access while preserving existing mail.",
    ],
    revoke: [
      "automation",
      "Revoke an agent key permanently. Keep inboxes open unless retireInboxes is explicitly requested.",
    ],
    setSending: [
      "automation",
      "Enable or disable sending for an agent key. Only the issuer can enable sending.",
    ],
    update: [
      "automation",
      "Extend an active agent inbox from now or keep it permanently with expiresIn null.",
    ],
  },
  ai: {
    deleteMemory: ["bulk_delete", "Delete all personal AI memory."],
    exportMemory: ["read", "Export personal AI memory."],
    forgetMemories: ["bulk_delete", "Forget AI memories in bulk."],
    forgetMemory: ["delete", "Forget one AI memory by ID."],
    interactMemory: ["write", "Record feedback on an AI memory."],
    interpretSearchQuery: [
      "read",
      "Turn a natural-language mail query into structured search filters.",
    ],
    learnFromMail: ["write", "Learn from selected messages in a mailbox."],
    memories: ["read", "Find personal AI memories."],
    memory: "internal",
    resetPersonalization: [
      "bulk_delete",
      "Reset AI personalization and learning history.",
    ],
    saveMemory: ["write", "Save an AI memory."],
    settings: ["read", "Read AI settings."],
    suggestReply: [
      "read",
      "Generate reply suggestions for a mail conversation.",
    ],
    updateLearningGuidance: ["write", "Update instructions for AI learning."],
    updatePersonalization: ["write", "Update AI personalization settings."],
    updatePrivacy: "internal",
  },
  billing: {
    assistantAccess: "internal",
    confirmTopUp: "internal",
    createCheckout: ["write", "Create a checkout URL for the user to open."],
    createCreditsCheckout: "internal",
    createPortal: [
      "write",
      "Create a billing portal URL for the user to open.",
    ],
    deletionPreflight: "internal",
    overview: ["read", "Read plan, usage, balance, and billing access."],
    resumeAccountBilling: "internal",
    syncCheckout: ["write", "Refresh the status of a completed checkout."],
    takeOverBilling: "internal",
    updateAutoTopUp: "internal",
    updateIncomingMailLimit: "internal",
  },
  calendar: {
    accounts: ["read", "List connected calendar accounts."],
    availability: "internal",
    bookingLinks: "internal",
    bookingResult: "internal",
    bookingView: "internal",
    calendars: ["read", "List calendars on a connected account."],
    colors: ["read", "List event colors for a calendar."],
    create: ["write", "Create an event on a calendar."],
    createBookingLink: "internal",
    createFromProposal: "internal",
    delete: ["delete", "Delete a specific calendar event."],
    event: ["read", "Read a calendar event."],
    events: ["read", "List events in a date range."],
    importInvitation: ["write", "Import an invitation from a mail message."],
    respond: [
      "write",
      "Respond to a calendar invitation. This may notify attendees.",
    ],
    revokeBookingLink: "internal",
    update: ["write", "Edit a calendar event."],
    updateColor: ["write", "Change a calendar event's color."],
  },
  chat: {
    cancel: ["write", "Stop a running Quieter chat response."],
    checkConnectorWrite: "internal",
    defaults: "internal",
    delete: ["delete", "Delete a Quieter chat."],
    get: ["read", "Read a Quieter chat and its messages."],
    list: ["read", "List Quieter chats."],
    modelTokenRates: "internal",
    rename: ["write", "Rename a Quieter chat."],
    reply: [
      "write",
      "Ask Quieter about a mailbox. Use a new messageId UUID for each turn and the same chatId to continue a chat.",
    ],
    retryConnectorWrite: "internal",
    transcribeAudio: ["read", "Transcribe a base64 audio recording."],
  },
  connectors: {
    accountAccess: "internal",
    actionDependencies: "internal",
    createDesktopSetup: "internal",
    desktopSetupResult: "internal",
    disconnect: [
      "mail_change",
      "Disconnect a connected app account. Supply its connectionId. Omitting it disconnects every account for the provider.",
    ],
    list: ["read", "List supported apps and current connections."],
    retryConnection: "internal",
    startConnection: [
      "write",
      "Get the Quieter settings URL to connect an app in the browser.",
    ],
  },
  correspondentHistory: {
    list: [
      "read",
      "List mail, memory, or commitments for a correspondent in a mailbox.",
    ],
    openSource: [
      "read",
      "Open the source email for a correspondent history result.",
    ],
  },
  mail: {
    applyChanges: [
      "mail_change",
      "Mark exact messages read or important, archive them as Done, change labels, or move them to Trash. In hosted mailboxes, managers can also delete messages in Trash or Spam permanently, which cannot be undone.",
    ],
    applySnooze: [
      "write",
      "Snooze a conversation or bring it back to the inbox.",
    ],
    bulkJobs: "internal",
    cancelManagedRuleBackfill: [
      "write",
      "Stop applying a mailbox rule to existing mail.",
    ],
    changeManagedMailboxAccess: [
      "write",
      "Change access to a managed mailbox.",
    ],
    createLabel: ["write", "Create a mailbox label."],
    createManagedImapCredential: "internal",
    createManagedMailbox: [
      "write",
      "Create a managed mailbox on a team domain.",
    ],
    createManagedMailboxForApiMessage: [
      "write",
      "Create a managed mailbox for a transactional sender.",
    ],
    createManagedRule: [
      "mail_change",
      "Create an ordered mailbox rule for Gmail or a managed mailbox. Use fixed filters and steps such as labeling or forwarding without AI.",
    ],
    createSenderRule: [
      "automation",
      "Block one exact sender address in Gmail or a managed mailbox. Move new messages to Spam or Trash for the whole mailbox without AI. Existing mail stays where it is.",
    ],
    createUpdateConnection: [
      "write",
      "Create a connection for live mailbox updates.",
    ],
    deleteDraft: ["delete", "Delete one saved draft."],
    deleteLabel: ["delete", "Delete a mailbox label."],
    deleteManagedMailbox: [
      "bulk_delete",
      "Delete a managed mailbox and its mail.",
    ],
    deleteManagedRule: [
      "automation",
      "Delete a mailbox rule. Removing a stop can let later rules forward mail.",
    ],
    deleteSenderRule: [
      "automation",
      "Stop a mailbox sender rule. Copy id, sender and action from mail.listSenderRules. Existing mail stays where it is.",
    ],
    disconnectMailbox: ["bulk_delete", "Disconnect a Gmail mailbox."],
    dismissGmailUsefulDetail: [
      "write",
      "Dismiss a detail extracted from a Gmail message.",
    ],
    getAttachment: [
      "read",
      "Download a specific attachment from its mailbox and message.",
    ],
    getComposeDelivery: "internal",
    getComposeSendStatus: [
      "read",
      "Check a send using mailboxId and sendOperationId. Pending or unknown sends may still complete. Rejected means a confirmed failure or cancellation.",
    ],
    getDraft: ["read", "Read a saved draft and attachment references."],
    getGmailMailboxPreferences: "internal",
    getHeldSend: ["read", "Read a send that can still be undone."],
    getInlineAttachments: "internal",
    getLabelOrganization: "internal",
    getMailCaptureStatus: [
      "read",
      "Check mailbox indexing and capture status.",
    ],
    getMailboxVerificationCodeExtraction: "internal",
    getManagedImapSettings: "internal",
    getManagedMailboxDetails: [
      "read",
      "Read a managed mailbox's settings and access.",
    ],
    getManagedRuleBackfill: [
      "read",
      "Check progress applying a rule to existing mail.",
    ],
    getMessageDelivery: [
      "read",
      "Read delivery details for a message in a mailbox.",
    ],
    getMessageInspector: ["read", "Inspect a message's headers and metadata."],
    getThread: [
      "read",
      "Read a conversation and its full message bodies. Use mailboxId and threadId from listThreads. To reply, copy the parent message's replyContext.",
    ],
    listConversationRows: "internal",
    listDomainCatchAllTargets: [
      "read",
      "List mailboxes eligible for whole-domain routing.",
    ],
    listGmailThreadUsefulDetails: [
      "read",
      "Read extracted details for a Gmail conversation.",
    ],
    listGmailUnreadCounts: ["read", "Get Gmail unread counts."],
    listGmailUsefulDetails: ["read", "List extracted details from Gmail."],
    listLabelSuggestions: "internal",
    listLabels: ["read", "List mailbox labels and their IDs."],
    listMailWebhooks: "internal",
    listMailboxRowIds: "internal",
    listMailboxes: [
      "read",
      "List Gmail, managed, and transactional mailboxes you can access.",
    ],
    listManagedLabelCounts: [
      "read",
      "Count messages in each managed mailbox label.",
    ],
    listManagedMailboxAdministration: [
      "read",
      "List managed mailboxes you can administer.",
    ],
    listManagedRuleBackfills: [
      "read",
      "List recent and active jobs applying rules to existing mail, including errors and failed runs.",
    ],
    listManagedRules: [
      "read",
      "List mailbox rules for Gmail or managed mailboxes in execution order, with filters, effects, enabled state, IDs and revisions. Use revision as expectedRevision for changes.",
    ],
    listMessageDeliveryStatuses: [
      "read",
      "Look up delivery status for selected message IDs.",
    ],
    listRecipientSuggestions: "internal",
    listSenderRules: [
      "read",
      "List blocked senders and exact address rules for Gmail or a managed mailbox.",
    ],
    listThreads: [
      "read",
      'Browse or search a mailbox with optional query and pageToken. Category defaults to inbox. Use category "all" for broader searches, "trash" for Trash or "spam" for Spam.',
    ],
    listUnreadInboxThreads: "internal",
    listVerificationCodes: [
      "read",
      "Find verification codes received in a mailbox.",
    ],
    markMessageAsRead: ["write", "Mark a specific message read."],
    markMessageAsUnread: ["write", "Mark a specific message unread."],
    markThreadAsRead: ["write", "Mark a conversation read."],
    markThreadAsUnread: ["write", "Mark a conversation unread."],
    moveGmailMailbox: ["write", "Change which team funds a Gmail mailbox."],
    moveMessageToTrash: ["delete", "Move one message to Trash."],
    moveTeamEnvironment: "internal",
    moveThreadToTrash: [
      "bulk_delete",
      "Move every message in a conversation to Trash. Use applyChanges with exact message IDs for a small explicit request.",
    ],
    previewManagedRule: [
      "read",
      "Preview which messages match a Gmail or managed mailbox rule.",
    ],
    previewManagedRuleBackfill: [
      "read",
      "Preview applying a saved rule to existing mail, including sample messages, counts and possible forwards. Supply retryBackfillId to preview resuming a failed job.",
    ],
    previewUnsubscribe: [
      "read",
      "Preview the unsubscribe email or the website that will receive the request.",
    ],
    pullMailboxChanges: [
      "read",
      "Read changes for several views of the same mailbox.",
    ],
    reorderManagedLabels: ["write", "Reorder a managed mailbox's labels."],
    reorderManagedRules: [
      "automation",
      "Reorder mailbox rules. Moving a rule before a stop can change which messages are forwarded.",
    ],
    revokeManagedImapCredential: "internal",
    rotateManagedImapCredential: "internal",
    saveDraft: [
      "write",
      "Save a draft without sending it. When supplying draftId, include the complete recipients (with to), subject, and bodyText or bodyHtml.",
    ],
    sendDraft: [
      "send",
      "Send the full draft with a new draft.sendOperationId UUID. Reuse it for retries.",
    ],
    sendMessage: [
      "send",
      "Send a new message, reply, or forward with a new message.sendOperationId UUID. Reuse it for retries. For replies, copy message.replyContext from mail.getThread.",
    ],
    setDefaultMailbox: ["write", "Set the default mailbox."],
    setGmailAutoLabeling: ["write", "Change automatic labeling for Gmail."],
    setGmailMailboxPreference: "internal",
    setGmailUsefulDetailFeedback: [
      "write",
      "Give feedback on a detail extracted from Gmail.",
    ],
    setGmailUsefulDetails: [
      "write",
      "Change automatic extraction of useful details from Gmail.",
    ],
    setMailWebhook: "internal",
    setMailboxVerificationCodeExtraction: "internal",
    setManagedImapEnabled: "internal",
    setManagedMailboxPreference: "internal",
    setManagedRuleEnabled: [
      "automation",
      "Pause or enable a mailbox rule using its current revision from mail.listManagedRules. Pausing a stop or enabling forwarding can change who receives new mail.",
    ],
    startGmailConnection: [
      "write",
      "Create a browser URL for the user to connect Gmail.",
    ],
    startManagedRuleBackfill: [
      "mail_change",
      "Apply an enabled mailbox rule to existing mail. Preview first with mail.previewManagedRuleBackfill. To resume a failed job include its retryBackfillId.",
    ],
    syncMailbox: ["read", "Read mailbox changes since a specific revision."],
    teamEnvironment: "internal",
    testMailWebhook: "internal",
    undoChanges: "internal",
    undoSend: ["write", "Undo a send during its hold period."],
    unsubscribeFromMessage: [
      "send",
      "Unsubscribe using the sender's list-unsubscribe instructions.",
    ],
    untrashMessage: ["write", "Restore a message from Trash."],
    untrashThread: ["write", "Restore a conversation from Trash."],
    updateGmailMailboxDisplayName: [
      "write",
      "Rename a Gmail mailbox in Quieter.",
    ],
    updateLabel: ["write", "Rename or recolor a mailbox label."],
    updateLabelDetails: [
      "write",
      "Edit a label's details or automatic labeling settings.",
    ],
    updateLabelOrganization: "internal",
    updateMailboxSwitcherOrder: [
      "write",
      "Reorder accounts and groups in the mailbox switcher.",
    ],
    updateManagedMailbox: [
      "write",
      "Edit a managed mailbox's address or settings.",
    ],
    updateManagedRule: [
      "automation",
      "Edit a mailbox rule and review how it affects later rules.",
    ],
    updateMessageLabels: [
      "mail_change",
      "Add or remove labels on a message. Use applyChanges for moves to Trash.",
    ],
    updateThreadLabels: [
      "mail_change",
      "Add or remove labels on a conversation. Use applyChanges for moves to Trash.",
    ],
  },
  mailAgent: {
    activate: [
      "automation",
      "Enable a reviewed AI action for incoming mail or manual runs using its revisionId and current version from mailAgent.get.",
    ],
    create: [
      "automation",
      "Create and enable a personal AI action for future incoming mail. Include exact recipient addresses for forwarding or sending. Use a new requestId UUID and reuse it for retries. Matching messages run without further confirmation.",
    ],
    deleteAction: [
      "delete",
      "Delete a quick AI action with its actionId and version from mailAgent.list. Existing drafts and results remain. For a reviewed action, use mailAgent.remove.",
    ],
    discardReview: [
      "delete",
      "Discard the pending AI action review using the version from mailAgent.get. Keep any active revision.",
    ],
    get: [
      "read",
      "Read the active and draft reviewed AI action, settings and readiness.",
    ],
    history: [
      "read",
      "List recent AI action runs, status, results and errors for this mailbox.",
    ],
    list: [
      "read",
      "List personal AI actions, availability, instructions, conditions, status, IDs and versions for this mailbox.",
    ],
    pause: ["write", "Pause the reviewed AI action in this mailbox."],
    remove: [
      "delete",
      "Remove the reviewed AI action and its pending changes using the version from mailAgent.get.",
    ],
    retry: [
      "automation",
      "Retry a failed AI action when mailAgent.list returns status.canRetry. Use the action ID and status.id as runId. The saved action may send mail or update connected apps.",
    ],
    review: [
      "write",
      "Use the mailbox's AI balance to review instructions and save a draft AI action specification.",
    ],
    run: [
      "mail_change",
      "Queue a manual run of a reviewed AI action for a selected incoming message. Reuse invocationId on retries.",
    ],
    threadResults: [
      "read",
      "Read personal AI action results for a conversation.",
    ],
    update: [
      "automation",
      "Edit, pause or resume a quick AI action from mailAgent.list. Include the current version and complete desired instruction, restrictions and enabled state. Enabled actions run without further confirmation.",
    ],
  },
  mailDomains: {
    checkSetup: [
      "write",
      "Check current domain DNS records and update verification status.",
    ],
    createSetup: ["write", "Add a mail domain and return its DNS setup."],
    get: ["read", "Read a domain's status and DNS records."],
    getDomainConnectAvailability: [
      "read",
      "Check whether a domain supports automatic DNS setup.",
    ],
    list: ["read", "List mail domains for a team."],
    remove: [
      "bulk_delete",
      "Remove a team's mail domain and its configuration.",
    ],
    setCatchAll: ["write", "Set or clear the catch-all mailbox on a domain."],
    startDomainConnect: [
      "write",
      "Get a browser URL to authorize automatic DNS setup.",
    ],
    updateMode: ["write", "Change what types of mail a domain handles."],
  },
  mailSnippets: {
    create: ["write", "Create a reusable mail snippet."],
    delete: ["delete", "Delete a mail snippet."],
    list: ["read", "List reusable mail snippets."],
    update: ["write", "Edit a mail snippet."],
  },
  onboarding: {
    complete: ["write", "Complete account onboarding with the user's choices."],
    getState: ["read", "Read account onboarding progress."],
  },
  operations: {
    access: ["read", "Check access to the platform operations console."],
    overview: [
      "read",
      "Read the platform operations overview. Requires platform admin.",
    ],
    setWaitlistOpen: [
      "write",
      "Set the platform waitlist state. Requires platform admin.",
    ],
    settings: [
      "read",
      "Read platform waitlist settings. Requires platform admin.",
    ],
    updateWaitlistNotice: "internal",
    waitlistApplicants: "internal",
    waitlistHistory: "internal",
  },
  organization: {
    createDivision: ["write", "Create a division within a team."],
    deleteDivision: ["delete", "Delete a team division."],
    getGmailMailActivity: "internal",
    getMailDeliveryMetrics: [
      "read",
      "Read transactional delivery metrics for a team.",
    ],
    getMailTrackingSettings: ["read", "Read team mail tracking settings."],
    getMailboxPreferences: "internal",
    listDivisions: ["read", "List divisions and their membership in a team."],
    listMailRecipientSuppressions: [
      "read",
      "List suppressed recipients using team account permissions.",
    ],
    listMailSuppressionAudit: [
      "read",
      "Read the team's suppression change history.",
    ],
    reconcileMailMessageDelivery: [
      "write",
      "Refresh a team's transactional delivery status.",
    ],
    sendTestEmail: "internal",
    setDivisionMember: [
      "write",
      "Add or remove one member of a team division.",
    ],
    setMailTrackingSettings: ["write", "Update mail tracking for a team."],
    setMailboxPreference: "internal",
    suppressMailRecipient: [
      "write",
      "Suppress delivery to a recipient for a team.",
    ],
    unsuppressMailRecipient: [
      "delete",
      "Remove a recipient from a team's suppression list.",
    ],
    updateDivision: ["write", "Edit a team division."],
  },
  organizationMailUsage: {
    overview: ["read", "Read a team's mail usage and limits."],
    updateSettings: "internal",
  },
  profilePictures: {
    list: "internal",
    mailbox: "internal",
    read: "internal",
    set: "internal",
  },
  reminders: {
    acceptSuggestion: [
      "write",
      "Create a reminder from a suggested follow-up.",
    ],
    change: ["write", "Complete, reschedule, or change a reminder."],
    create: ["write", "Set a reminder for a date or conversation."],
    dismissSuggestion: ["write", "Dismiss a follow-up reminder suggestion."],
    dueSummary: "internal",
    get: ["read", "Read one reminder."],
    list: ["read", "List reminders in a mailbox."],
    preferences: ["read", "Read reminder preferences."],
    suggestion: ["read", "Read a suggested follow-up reminder."],
    updatePreferences: ["write", "Change reminder preferences."],
  },
  scheduledSends: {
    cancel: [
      "write",
      "Cancel a queued send and restore the draft when available.",
    ],
    count: "internal",
    create: [
      "send",
      "Schedule a full message using a new message.sendOperationId UUID. If interrupted, check scheduledSends.getByOperation with the same mailboxId and sendOperationId before retrying.",
    ],
    getByOperation: ["read", "Look up a scheduled send by operation ID."],
    list: ["read", "List queued and failed scheduled sends for a mailbox."],
    preview: "internal",
    recoverAttempt: [
      "write",
      "Look up an uncertain scheduling attempt and recover if it was abandoned.",
    ],
    reschedule: ["write", "Change the time of an already scheduled message."],
  },
  search: {
    changeOlderMail: "internal",
    history: ["read", "Search available mail history across a mailbox."],
    olderMail: "internal",
    olderMailFunding: "internal",
    pause: ["write", "Pause mail history indexing."],
    payer: "internal",
    prepare: ["write", "Prepare a mailbox for history search."],
    previewOlderMail: "internal",
    startOlderMail: "internal",
    status: ["read", "Check readiness for mail history search."],
  },
  session: { operationsAccess: "internal", user: "internal" },
} satisfies Actions;

export const resolveOrpcAction = async (name: string) => {
  const { appRouter } = await import("../routers");
  const { default: procedure } = await unlazy(
    getRouter(appRouter, name.split("."))
  );
  if (!isProcedure(procedure)) {
    throw new Error(`Missing MCP procedure ${name}.`);
  }
  const schema: unknown = procedure["~orpc"].inputSchema;
  if (schema !== undefined && !(schema instanceof z.ZodType)) {
    throw new Error(`Unsupported MCP input schema for ${name}.`);
  }
  return {
    run: async (input: unknown, context: OrpcContext): Promise<unknown> =>
      await call(procedure, schema === undefined ? undefined : input, {
        context,
        path: name.split("."),
        signal: context.signal,
      }),
    schema: schema ?? z.strictObject({}),
  };
};

export const parseActionInput = <Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
  field?: string
): z.output<Schema> => {
  const parsed = z.safeParse(schema, input);
  if (!parsed.success) {
    throw new ORPCError("BAD_REQUEST", {
      message: z.prettifyError({
        issues: parsed.error.issues.map(({ message, path }) => ({
          message,
          path: ["input", ...(field ? [field] : []), ...path],
        })),
      }),
    });
  }
  return parsed.data;
};
