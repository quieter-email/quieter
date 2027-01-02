import {
  gmailAttachmentResultSchema,
  gmailLabelListResultSchema,
  gmailMessageResultSchema,
  gmailMessagesResultSchema,
  gmailSearchResultSchema,
  gmailThreadResultSchema,
  linearToolCallInputSchema,
  mailboxOverviewResultSchema,
  modifyMailBatchResultSchema,
  modifyMailResultSchema,
} from "@quieter/ai/chat-agent";
import {
  calendarEventsToolResultSchema,
  calendarEventToolResultSchema,
  calendarListToolResultSchema,
  calendarToolErrorSchema,
  editComposeInputSchema,
  editComposeOutputSchema,
  getWorkspaceOutputSchema,
  openComposeInputSchema,
  openPanelInputSchema,
  openPanelOutputSchema,
  openComposeOutputSchema,
  openInlineComposeInputSchema,
  openInlineComposeOutputSchema,
  resolveMailMutationReview,
  saveComposeDraftInputSchema,
  saveComposeDraftOutputSchema,
  sendMailOutputSchema,
} from "@quieter/ai/chat-tools";
import {
  getActionEffect,
  describeActionName,
  getToolName,
  humanizeToolName,
  isChatToolPart,
} from "@quieter/app/features/chat/domain/chat-tools";
import type {
  ChatToolApproval,
  ChatToolPart,
} from "@quieter/app/features/chat/domain/chat-tools";
import { parseMailReference } from "@quieter/app/features/chat/domain/mail-reference";
import { calendarMutationResultSchema } from "@quieter/calendar";
import type { CalendarEventTime } from "@quieter/calendar";
import { reminderSchema } from "@quieter/mail/reminders";
import type { UIMessage } from "ai";
import { z } from "zod";

type ActivityCategory =
  | "mail"
  | "search"
  | "calendar"
  | "draft"
  | "connection"
  | "workspace";
type MailSource = NonNullable<ReturnType<typeof parseMailReference>>;

export type RoutineActivity = {
  category: ActivityCategory;
  context: string[];
  id: string;
  kind: "operation";
  phase: "running" | "complete" | "skipped" | "unavailable";
  sources: MailSource[];
  title: string;
};

export type ExceptionalActivity =
  | {
      category: ActivityCategory;
      id: string;
      kind: "failure";
      message: string;
      connectorRecovery?: { retryUntil: number | null };
      sources: MailSource[];
      title: string;
    }
  | {
      approval: ChatToolApproval | null;
      id: string;
      input: unknown;
      kind: "approval";
      title: string;
    };

const connectorRecoverySchema = z.object({
  retryUntil: z.number().int().positive().nullable(),
});

export const isUnconfirmedConnectorTool = (
  part: UIMessage["parts"][number]
) => {
  if (
    (part.type !== "tool-connector_write" &&
      part.type !== "tool-linear_write") ||
    !isChatToolPart(part)
  ) {
    return false;
  }
  if (part.state === "output-error") {
    return !("attempted" in part && part.attempted === false);
  }
  if (part.state !== "output-available") {
    return false;
  }
  const { output } = part;
  const status =
    typeof output === "object" && output !== null && "status" in output
      ? output.status
      : undefined;
  return status !== "success" && status !== "rejected" && status !== "checked";
};

export type ChatActivitySegment =
  | { id: string; kind: "text"; text: string }
  | {
      id: string;
      kind: "activity";
      steps: [RoutineActivity, ...RoutineActivity[]];
    }
  | ExceptionalActivity;

const operations: Record<
  string,
  {
    category: ActivityCategory;
    complete: string;
    failed: string;
    pending: string;
    subject: string;
  }
> = {
  change_reminder: {
    category: "workspace",
    complete: "Updated your reminder",
    failed: "Couldn't update your reminder",
    pending: "Updating your reminder…",
    subject: "Reminder",
  },
  connector_list_accounts: {
    category: "connection",
    complete: "Found connected accounts",
    failed: "Couldn't find connected accounts",
    pending: "Finding connected accounts…",
    subject: "Connected accounts",
  },
  connector_list_tools: {
    category: "connection",
    complete: "Checked your connected account",
    failed: "Couldn't check this connected account",
    pending: "Checking your connected account…",
    subject: "Connected account",
  },
  connector_read: {
    category: "connection",
    complete: "Read connected content",
    failed: "Couldn't read the connected content",
    pending: "Reading connected content…",
    subject: "Connected content",
  },
  connector_write: {
    category: "connection",
    complete: "Updated your connected account",
    failed: "Couldn't complete this change",
    pending: "Updating your connected account…",
    subject: "Connected account update",
  },
  create_calendar_event: {
    category: "calendar",
    complete: "Created an event",
    failed: "Couldn't create the event",
    pending: "Creating an event…",
    subject: "Calendar event",
  },
  create_reminder: {
    category: "workspace",
    complete: "Set your reminder",
    failed: "Couldn't set your reminder",
    pending: "Setting your reminder…",
    subject: "Reminder",
  },
  delete_calendar_event: {
    category: "calendar",
    complete: "Deleted the event",
    failed: "Couldn't delete the event",
    pending: "Deleting the event…",
    subject: "Calendar event",
  },
  edit_compose: {
    category: "draft",
    complete: "Updated your draft",
    failed: "Couldn't update your draft",
    pending: "Updating your draft…",
    subject: "Draft",
  },
  get_bulk_mail_status: {
    category: "mail",
    complete: "Checked bulk mail progress",
    failed: "Couldn't check bulk mail progress",
    pending: "Checking bulk mail progress…",
    subject: "Bulk mail progress",
  },
  get_calendar_event: {
    category: "calendar",
    complete: "Read the event",
    failed: "Couldn't load this event",
    pending: "Reading the event…",
    subject: "Calendar event",
  },
  get_mailbox_overview: {
    category: "mail",
    complete: "Checked your mailbox",
    failed: "Couldn't check your mailbox",
    pending: "Checking your mailbox…",
    subject: "Mailbox overview",
  },
  get_reminder: {
    category: "workspace",
    complete: "Checked your reminder",
    failed: "Couldn't load your reminder",
    pending: "Checking your reminder…",
    subject: "Reminder",
  },
  get_workspace: {
    category: "workspace",
    complete: "Checked your workspace",
    failed: "Couldn't read the current view",
    pending: "Checking your workspace…",
    subject: "Workspace",
  },
  linear_list_tools: {
    category: "connection",
    complete: "Checked your connected account",
    failed: "Couldn't check this connected account",
    pending: "Checking your connected account…",
    subject: "Connected account",
  },
  linear_read: {
    category: "connection",
    complete: "Read connected content",
    failed: "Couldn't read the connected content",
    pending: "Reading connected content…",
    subject: "Connected content",
  },
  linear_write: {
    category: "connection",
    complete: "Updated your connected account",
    failed: "Couldn't complete this change",
    pending: "Updating your connected account…",
    subject: "Connected account update",
  },
  list_calendar_events: {
    category: "calendar",
    complete: "Checked your calendar",
    failed: "Couldn't load your calendar",
    pending: "Checking your calendar…",
    subject: "Calendar events",
  },
  list_calendars: {
    category: "calendar",
    complete: "Checked your calendars",
    failed: "Couldn't load your calendars",
    pending: "Checking your calendars…",
    subject: "Calendars",
  },
  list_gmail_labels: {
    category: "mail",
    complete: "Checked your mail labels",
    failed: "Couldn't load your mail labels",
    pending: "Checking your mail labels…",
    subject: "Mail labels",
  },
  list_reminders: {
    category: "workspace",
    complete: "Checked your reminders",
    failed: "Couldn't load your reminders",
    pending: "Checking your reminders…",
    subject: "Reminders",
  },
  modify_mail: {
    category: "mail",
    complete: "Updated your mail",
    failed: "Couldn't update your mail",
    pending: "Updating your mail…",
    subject: "Mail update",
  },
  modify_mail_batch: {
    category: "mail",
    complete: "Updated your mail",
    failed: "Couldn't update your mail",
    pending: "Updating your mail…",
    subject: "Mail updates",
  },
  navigate: {
    category: "workspace",
    complete: "Opened your mail",
    failed: "Couldn't open your mail",
    pending: "Opening your mail…",
    subject: "Mail workspace",
  },
  navigate_calendar: {
    category: "calendar",
    complete: "Opened your calendar",
    failed: "Couldn't open your calendar",
    pending: "Opening your calendar…",
    subject: "Calendar workspace",
  },
  open_compose: {
    category: "draft",
    complete: "Prepared your draft",
    failed: "Couldn't open a draft",
    pending: "Preparing your draft…",
    subject: "Draft",
  },
  open_inline_compose: {
    category: "draft",
    complete: "Prepared your conversation draft",
    failed: "Couldn't open a conversation draft",
    pending: "Preparing your conversation draft…",
    subject: "Conversation draft",
  },
  open_panel: {
    category: "workspace",
    complete: "Opened a panel",
    failed: "Couldn't open the panel",
    pending: "Opening a panel…",
    subject: "Panel",
  },
  prepare_bulk_mail: {
    category: "mail",
    complete: "Created a bulk mail job",
    failed: "Couldn't prepare the bulk mail job",
    pending: "Preparing a bulk mail job…",
    subject: "Bulk mail job",
  },
  quieter_change: {
    category: "workspace",
    complete: "Made the change",
    failed: "Couldn't complete this change",
    pending: "Making the change…",
    subject: "Change",
  },
  quieter_find_actions: {
    category: "workspace",
    complete: "Found what to do next",
    failed: "Couldn't find a way to do this",
    pending: "Finding what to do next…",
    subject: "Next steps",
  },
  quieter_preview_change: {
    category: "workspace",
    complete: "Prepared the change for review",
    failed: "Couldn't prepare this change",
    pending: "Preparing the change for review…",
    subject: "Change preview",
  },
  quieter_read: {
    category: "workspace",
    complete: "Checked your workspace",
    failed: "Couldn't load this information",
    pending: "Checking your workspace…",
    subject: "Workspace details",
  },
  read_gmail_attachment: {
    category: "mail",
    complete: "Read the attachment",
    failed: "Couldn't read this attachment",
    pending: "Reading the attachment…",
    subject: "Attachment",
  },
  read_gmail_message: {
    category: "mail",
    complete: "Read the email",
    failed: "Couldn't load this email",
    pending: "Reading the email…",
    subject: "Email",
  },
  read_gmail_messages: {
    category: "mail",
    complete: "Read your emails",
    failed: "Couldn't load these emails",
    pending: "Reading your emails…",
    subject: "Emails",
  },
  read_gmail_thread: {
    category: "mail",
    complete: "Read the conversation",
    failed: "Couldn't load this conversation",
    pending: "Reading the conversation…",
    subject: "Conversation",
  },
  read_mail_thread: {
    category: "mail",
    complete: "Read the conversation",
    failed: "Couldn't load this conversation",
    pending: "Reading the conversation…",
    subject: "Conversation",
  },
  respond_to_calendar_event: {
    category: "calendar",
    complete: "Responded to the invitation",
    failed: "Couldn't respond to the invitation",
    pending: "Responding to the invitation…",
    subject: "Calendar invitation",
  },
  save_compose_draft: {
    category: "draft",
    complete: "Saved your draft",
    failed: "Couldn't save your draft",
    pending: "Saving your draft…",
    subject: "Draft",
  },
  search_gmail: {
    category: "search",
    complete: "Searched your mail",
    failed: "Couldn't search your mail",
    pending: "Searching your mail…",
    subject: "Mail search",
  },
  search_mail: {
    category: "search",
    complete: "Searched your mail",
    failed: "Couldn't search your mail",
    pending: "Searching your mail…",
    subject: "Mail search",
  },
  search_semantic_mail: {
    category: "search",
    complete: "Found related emails",
    failed: "Couldn't find related emails",
    pending: "Finding related emails…",
    subject: "Related emails",
  },
  send_mail: {
    category: "draft",
    complete: "Sent your email",
    failed: "Couldn't send your email",
    pending: "Sending your email…",
    subject: "Email",
  },
  stop_bulk_mail: {
    category: "mail",
    complete: "Sent the bulk mail stop request",
    failed: "Couldn't stop the bulk mail job",
    pending: "Stopping the bulk mail job…",
    subject: "Bulk mail stop request",
  },
  update_calendar_event: {
    category: "calendar",
    complete: "Updated the event",
    failed: "Couldn't update the event",
    pending: "Updating the event…",
    subject: "Calendar event",
  },
};

const actionNameSchema = z.object({ action: z.string().min(1) });

const mailReadActivitySchema = z.object({
  coverage: z
    .object({
      complete: z.boolean(),
    })
    .optional(),
  mailLookbackDays: z.number().int().positive().optional(),
  messages: z.array(
    z.object({
      from: z.string().optional(),
      id: z.string(),
      subject: z.string().optional(),
      threadId: z.string(),
    })
  ),
  nextPageToken: z.string().optional(),
  retainedOnly: z.boolean().optional(),
  status: z.literal("success"),
  subject: z.string().optional(),
});

const mailSources = (
  messages: { id: string; threadId: string; subject?: string; from?: string }[]
): MailSource[] =>
  messages.flatMap((message) => {
    const query = new URLSearchParams({
      messageId: message.id,
      threadId: message.threadId,
    });
    if (message.subject) {
      query.set("subject", message.subject);
    }
    if (message.from) {
      query.set("from", message.from);
    }
    const reference = parseMailReference(`/mail-reference?${query}`);
    return reference === null ? [] : [reference];
  });

export const formatActivityTime = (time: CalendarEventTime): string => {
  if (time.kind === "all-day") {
    const format = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeZone: "UTC",
    });
    return `${format.formatRange(new Date(time.startDate), new Date(new Date(time.endDate).getTime() - 86_400_000))}, all day`;
  }
  return `${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: time.timeZone }).formatRange(new Date(time.start), new Date(time.end))}, ${time.timeZone}`;
};

const describeActivity = (
  part: ChatToolPart,
  approval: ChatToolApproval | undefined
): RoutineActivity | ExceptionalActivity => {
  const name = getToolName(part.type);
  const operation = operations[name] ?? {
    category: "connection",
    complete: "Completed your request",
    failed: "Couldn't complete your request",
    pending: "Working on your request…",
    subject: "Connected activity",
  };
  if (part.state === "approval-requested") {
    const command = linearToolCallInputSchema.safeParse(part.input);
    let title = "Confirm this action?";
    if (command.success) {
      title = `${humanizeToolName(command.data.toolName)}?`;
    }
    if (approval?.calendarReview) {
      const action = {
        create_calendar_event: "Create",
        delete_calendar_event: "Delete",
        respond_to_calendar_event: "Respond to",
        update_calendar_event: "Update",
      }[name];
      title = `${action ?? "Change"} “${approval.calendarReview.title}”?`;
    }
    if (approval?.actionReview) {
      ({ title } = getActionEffect(approval.actionReview));
    }
    const mailReview =
      approval?.mailReview ??
      resolveMailMutationReview({ input: part.input, toolName: name });
    if (mailReview) {
      const item = mailReview.target === "message" ? "email" : "conversation";
      const items = `${mailReview.count} ${item}${mailReview.count === 1 ? "" : "s"}`;
      title = {
        mark_read: `Mark ${items} as read?`,
        mark_unread: `Mark ${items} as unread?`,
        star: `Star ${items}?`,
        trash: `Move ${items} to trash?`,
        unstar: `Unstar ${items}?`,
        untrash: `Restore ${items} from trash?`,
      }[mailReview.action];
    }
    return {
      approval: approval ?? null,
      id: part.toolCallId,
      input: part.input,
      kind: "approval",
      title,
    };
  }
  if (name === "modify_mail_batch" && part.state === "output-available") {
    const parsed = modifyMailBatchResultSchema.safeParse(part.output);
    if (parsed.success) {
      const { action, results, target } = parsed.data;
      const confirmed = results.filter(
        (result) => result.status === "success"
      ).length;
      const unconfirmed = results.filter(
        (result) => result.status === "error"
      ).length;
      const skipped = results.length - confirmed - unconfirmed;
      const item = target === "message" ? "email" : "conversation";
      const items = `${confirmed} ${item}${confirmed === 1 ? "" : "s"}`;
      const title = {
        mark_read: `Marked ${items} as read`,
        mark_unread: `Marked ${items} as unread`,
        star: `Starred ${items}`,
        trash: `Moved ${items} to trash`,
        unstar: `Removed stars from ${items}`,
        untrash: `Restored ${items}`,
      }[action];
      if (parsed.data.status === "error") {
        const message = [
          parsed.data.error,
          unconfirmed > 0 ? `Couldn't confirm ${unconfirmed}.` : undefined,
          skipped > 0 ? `Skipped ${skipped}.` : undefined,
        ]
          .filter(Boolean)
          .join(" ");
        return {
          category: "mail",
          id: part.toolCallId,
          kind: "failure",
          message,
          sources: [],
          title: confirmed > 0 ? title : "No mail changes confirmed",
        };
      }
      return {
        category: "mail",
        context: [],
        id: part.toolCallId,
        kind: "operation",
        phase: "complete",
        sources: [],
        title,
      };
    }
  }
  const isConnectorWrite =
    name === "connector_write" || name === "linear_write";
  if (
    isConnectorWrite &&
    part.state === "output-available" &&
    typeof part.output === "object" &&
    part.output !== null &&
    "status" in part.output &&
    part.output.status === "checked"
  ) {
    return {
      category: operation.category,
      context: ["Original outcome unconfirmed"],
      id: part.toolCallId,
      kind: "operation",
      phase: "complete",
      sources: [],
      title: "Change checked in connected account",
    };
  }
  const errorSchema = isConnectorWrite
    ? z.object({
        error: z.string(),
        status: z.enum(["error", "rejected", "unknown"]),
      })
    : calendarToolErrorSchema;
  const returnedError =
    part.state === "output-available"
      ? errorSchema.safeParse(part.output)
      : null;
  const unconfirmed = isUnconfirmedConnectorTool(part);
  if (
    unconfirmed ||
    part.state === "output-error" ||
    returnedError?.success === true
  ) {
    let message = "The action could not be completed. Try again.";
    if (part.state === "output-error") {
      message = part.errorText;
    } else if (returnedError?.success === true) {
      message = returnedError.data.error;
    } else if (unconfirmed) {
      message = "Check the affected item in the connected account.";
    }
    return {
      category: operation.category,
      connectorRecovery:
        unconfirmed && "connectorWriteRecovery" in part
          ? connectorRecoverySchema.safeParse(part.connectorWriteRecovery).data
          : undefined,
      id: part.toolCallId,
      kind: "failure",
      message,
      sources: [],
      title: unconfirmed ? "Couldn't confirm this change" : operation.failed,
    };
  }
  let phase: RoutineActivity["phase"] = "running";
  if (
    part.state === "output-denied" ||
    (part.state === "approval-responded" && !part.approval.approved)
  ) {
    phase = "skipped";
  } else if (part.state === "output-available") {
    phase = "unavailable";
  }
  const action = name.startsWith("quieter_")
    ? actionNameSchema.safeParse(part.input)
    : undefined;
  let { category } = operation;
  if (action?.success === true) {
    if (action.data.action.startsWith("calendar.")) {
      category = "calendar";
    } else if (action.data.action.startsWith("mail")) {
      category = "mail";
    }
  }
  const activity: RoutineActivity = {
    category,
    context:
      action?.success === true ? [describeActionName(action.data.action)] : [],
    id: part.toolCallId,
    kind: "operation",
    phase,
    sources: [],
    title:
      part.state === "output-available" ? operation.subject : operation.pending,
  };
  if (activity.phase === "skipped") {
    activity.title = `${operation.subject} skipped`;
    return activity;
  }
  if (part.state !== "output-available") {
    return activity;
  }
  switch (name) {
    case "create_reminder":
    case "change_reminder":
    case "get_reminder": {
      const result = reminderSchema.safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = [result.data.title];
        if (result.data.target.kind === "thread") {
          activity.sources = mailSources([
            {
              id: result.data.target.anchorMessageId,
              subject: result.data.title,
              threadId: result.data.target.threadId,
            },
          ]);
        }
      }
      break;
    }
    case "list_reminders": {
      const result = z
        .object({
          items: z.array(reminderSchema),
          nextCursor: z.string().nullable(),
        })
        .safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title =
          result.data.items.length === 0
            ? "No reminders found"
            : operation.complete;
        activity.context = result.data.nextCursor
          ? ["More reminders are available."]
          : [];
      }
      break;
    }
    case "search_mail":
    case "search_semantic_mail":
    case "read_mail_thread": {
      const result = mailReadActivitySchema.safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title =
          name !== "read_mail_thread" && result.data.messages.length === 0
            ? `No ${name === "search_semantic_mail" ? "related" : "matching"} emails`
            : operation.complete;
        let scopeContext: string[] = [];
        if (result.data.mailLookbackDays !== undefined) {
          scopeContext = [
            `Searched ${result.data.retainedOnly === true ? "retained " : ""}mail from the last ${result.data.mailLookbackDays} days.`,
          ];
        } else if (name === "search_semantic_mail") {
          scopeContext = [
            result.data.retainedOnly === true
              ? "Searched saved mail, including older emails already prepared for search."
              : "Older emails already prepared for search can appear in the results.",
          ];
        } else if (result.data.retainedOnly === true) {
          scopeContext = ["Only retained mail was searched."];
        }
        activity.context = [
          ...(result.data.subject ? [result.data.subject] : []),
          ...(result.data.nextPageToken ? ["More matches are available."] : []),
          ...(result.data.coverage?.complete === false
            ? ["Some recent mail isn't ready to search yet."]
            : []),
          ...scopeContext,
        ];
        activity.sources = mailSources(result.data.messages);
      }
      break;
    }
    case "search_gmail": {
      const result = gmailSearchResultSchema.options[0].safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title =
          result.data.messages.length === 0
            ? "No matching emails"
            : `Found ${result.data.messages.length} ${result.data.messages.length === 1 ? "email" : "emails"}`;
        activity.context = [
          result.data.query,
          ...(result.data.nextPageToken ? ["More matches are available."] : []),
        ];
        activity.sources = mailSources(result.data.messages);
      }
      break;
    }
    case "read_gmail_thread": {
      const result = gmailThreadResultSchema.options[0].safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = [
          ...(result.data.subject ? [result.data.subject] : []),
          ...(result.data.omittedMessageCount > 0
            ? [
                `${result.data.messages.length} recent emails read; earlier emails were not included.`,
              ]
            : []),
          ...(result.data.messages.some((message) => message.bodyTruncated)
            ? ["Some message text was shortened."]
            : []),
        ];
        activity.sources = mailSources(
          result.data.messages.map((message) => ({
            ...message,
            subject: result.data.subject,
            threadId: result.data.threadId,
          }))
        );
      }
      break;
    }
    case "read_gmail_message": {
      const result = gmailMessageResultSchema.options[0].safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = result.data.bodyTruncated
          ? ["Some message text was shortened."]
          : [];
        activity.sources = mailSources([result.data]);
      }
      break;
    }
    case "read_gmail_messages": {
      const result = gmailMessagesResultSchema.options[0].safeParse(
        part.output
      );
      if (result.success) {
        activity.phase = "complete";
        activity.title = `Read ${result.data.messages.length} ${result.data.messages.length === 1 ? "email" : "emails"}`;
        activity.sources = mailSources(result.data.messages);
        if (result.data.failed.length > 0) {
          return {
            category: operation.category,
            id: part.toolCallId,
            kind: "failure",
            message: `${result.data.messages.length} ${result.data.messages.length === 1 ? "email was" : "emails were"} read. ${result.data.failed.length} could not be loaded.`,
            sources: activity.sources,
            title: "Some emails could not be read",
          };
        }
        if (result.data.messages.some((message) => message.bodyTruncated)) {
          activity.context.push("Some message text was shortened.");
        }
      }
      break;
    }
    case "read_gmail_attachment": {
      const result = gmailAttachmentResultSchema.options[0].safeParse(
        part.output
      );
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = [
          result.data.fileName,
          ...(result.data.contentTruncated
            ? ["Some attachment text was shortened."]
            : []),
        ];
      }
      break;
    }
    case "modify_mail": {
      const result = modifyMailResultSchema.options[0].safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title = {
          mark_read: "Marked your mail as read",
          mark_unread: "Marked your mail as unread",
          star: "Starred your mail",
          trash: "Moved your mail to trash",
          unstar: "Removed the star",
          untrash: "Restored your mail",
        }[result.data.action];
      }
      break;
    }
    case "get_mailbox_overview": {
      const result = mailboxOverviewResultSchema.options[0].safeParse(
        part.output
      );
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        if (result.data.unreadMessages !== undefined) {
          activity.context = [
            `About ${result.data.unreadMessages} unread emails`,
          ];
        }
      }
      break;
    }
    case "list_gmail_labels": {
      const result = gmailLabelListResultSchema.options[0].safeParse(
        part.output
      );
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = [
          result.data.labels.map((label) => label.name).join(", "),
        ];
      }
      break;
    }
    case "list_calendars": {
      const result = calendarListToolResultSchema.safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = result.data.calendars.map(
          (calendar) => calendar.name
        );
      }
      break;
    }
    case "list_calendar_events": {
      const result = calendarEventsToolResultSchema.safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title =
          result.data.events.length === 0
            ? "No events in that time"
            : `Found ${result.data.events.length} ${result.data.events.length === 1 ? "event" : "events"}`;
        activity.context = result.data.events.map(
          (event) => `${event.title}, ${formatActivityTime(event.time)}`
        );
      }
      break;
    }
    case "get_calendar_event": {
      const result = calendarEventToolResultSchema.safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = [
          result.data.event.title,
          formatActivityTime(result.data.event.time),
        ];
      }
      break;
    }
    case "create_calendar_event":
    case "update_calendar_event":
    case "delete_calendar_event":
    case "respond_to_calendar_event": {
      const result = calendarMutationResultSchema.safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        const { event } = result.data;
        activity.context = event
          ? [event.title, formatActivityTime(event.time)]
          : [];
      }
      break;
    }
    case "open_panel": {
      const command = openPanelInputSchema.safeParse(part.input);
      const result = openPanelOutputSchema.safeParse(part.output);
      if (result.success && command.success) {
        const label = {
          "command-palette": "Command palette",
          "keyboard-shortcuts": "Keyboard shortcuts",
          "mail-search": "Mail search",
          "new-calendar-event": "New event",
          reminders: "Reminders",
          settings: "Settings",
          snooze: "Snooze",
        }[command.data.panel];
        activity.phase = "complete";
        activity.title =
          result.data.status === "opening"
            ? "Opening Settings"
            : operation.complete;
        activity.context = [label];
      }
      break;
    }
    case "open_inline_compose": {
      const result = openInlineComposeOutputSchema.safeParse(part.output);
      const command = openInlineComposeInputSchema.safeParse(part.input);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = command.success
          ? [
              {
                forward: "Forward",
                reply: "Reply",
                "reply-all": "Reply all",
              }[command.data.action],
            ]
          : [];
      }
      break;
    }
    case "open_compose":
    case "edit_compose": {
      const result = (
        name === "open_compose"
          ? openComposeOutputSchema
          : editComposeOutputSchema
      ).safeParse(part.output);
      const command = (
        name === "open_compose"
          ? openComposeInputSchema
          : editComposeInputSchema
      ).safeParse(part.input);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
        activity.context = command.success
          ? [command.data.to, command.data.subject].filter(
              (value): value is string =>
                typeof value === "string" && value !== ""
            )
          : [];
      }
      break;
    }
    case "save_compose_draft":
    case "send_mail": {
      const result = (
        name === "send_mail"
          ? sendMailOutputSchema
          : saveComposeDraftOutputSchema
      ).safeParse(part.output);
      const command = saveComposeDraftInputSchema.safeParse(part.input);
      if (result.success) {
        activity.phase = "complete";
        activity.title =
          result.data.status === "held"
            ? "Email accepted for delivery"
            : operation.complete;
        activity.context = command.success
          ? [command.data.draft.to, command.data.draft.subject].filter(
              (value): value is string =>
                typeof value === "string" && value !== ""
            )
          : [];
      }
      break;
    }
    case "quieter_find_actions":
    case "quieter_read":
    case "quieter_change":
    case "quieter_preview_change": {
      const result = z.object({ status: z.string() }).safeParse(part.output);
      const status = result.success ? result.data.status : "success";
      if (
        status === "success" ||
        status === "applied" ||
        (name === "quieter_preview_change" && status === "review_required")
      ) {
        activity.phase = "complete";
        activity.title = operation.complete;
      }
      break;
    }
    case "get_workspace":
    case "navigate":
    case "navigate_calendar": {
      const result = getWorkspaceOutputSchema.safeParse(part.output);
      if (result.success) {
        activity.phase = "complete";
        activity.title = operation.complete;
      }
      break;
    }
    default: {
      if (
        typeof part.output === "object" &&
        part.output !== null &&
        "status" in part.output &&
        part.output.status === "success"
      ) {
        activity.phase = "complete";
        activity.title = operation.complete;
      }
    }
  }
  return activity;
};

export const getChatActivitySegments = ({
  parts,
  approvals,
}: {
  parts: UIMessage["parts"];
  approvals: ChatToolApproval[];
}): ChatActivitySegment[] => {
  const approvalsByCall = new Map(
    approvals.map((approval) => [approval.toolCallId, approval])
  );
  const segments: ChatActivitySegment[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.type === "text" && part.text.trim() !== "") {
      segments.push({ id: `text:${index}`, kind: "text", text: part.text });
    } else if (isChatToolPart(part)) {
      const activity = describeActivity(
        part,
        approvalsByCall.get(part.toolCallId)
      );
      if (
        part.type === "tool-quieter_find_actions" &&
        activity.kind === "operation" &&
        activity.phase === "complete"
      ) {
        continue;
      }
      const previous = segments.at(-1);
      if (activity.kind === "operation") {
        if (previous?.kind === "activity") {
          previous.steps.push(activity);
        } else {
          segments.push({
            id: activity.id,
            kind: "activity",
            steps: [activity],
          });
        }
      } else {
        segments.push(activity);
      }
    }
  }
  return segments;
};
