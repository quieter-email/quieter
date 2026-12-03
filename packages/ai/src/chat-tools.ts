import {
  calendarAccountBaseSchema,
  calendarAccountSchema,
  calendarCreateInputSchema,
  calendarDateSchema,
  calendarDeleteInputSchema,
  calendarEventSchema,
  calendarRespondInputSchema,
  calendarSummarySchema,
  calendarTimeZoneSchema,
  calendarUpdateInputSchema,
  calendarViewSchema,
  calendarWorkspaceSchema,
} from "@quieter/calendar";
import type {
  CalendarAccount,
  CalendarEvent,
  CalendarEventTime,
  CalendarSummary,
} from "@quieter/calendar";
import {
  composeDraftAnchorSchema,
  composeSenderNameSchema,
} from "@quieter/mail/compose/schema";
import { followUpReminderIntentSchema } from "@quieter/mail/reminders";
import { isToolUIPart, tool } from "ai";
import type { ToolSet, UIMessage } from "ai";
import { z } from "zod";

export const assistantCapabilitySchema = z.enum([
  "navigate",
  "compose",
  "edit_compose",
  "save_draft",
  "send_mail",
  "modify_mail",
  "modify_calendar",
]);

export const workspaceViewSchema = z.enum([
  "inbox",
  "all-inboxes",
  "done",
  "later",
  "scheduled",
  "important",
  "unread",
  "spam",
  "sent",
  "trash",
  "drafts",
  "snippets",
  "labels",
  "rules",
  "compose",
  "calendar",
]);
// Scheduled messages now lead Sent; "scheduled" stays readable for older clients.
export const navigableWorkspaceViewSchema = workspaceViewSchema.exclude([
  "compose",
  "calendar",
  "scheduled",
]);

const optionalText = z.string().trim().max(10_000).optional();
const optionalIdentifier = z.string().trim().min(1).max(256).optional();

const foregroundComposeAssetSchema = z
  .object({
    gmailAttachmentId: optionalIdentifier,
    id: z.string().trim().min(1).max(256),
    mimeType: z.string().trim().min(1).max(998),
    name: z.string().trim().min(1).max(998),
    size: z
      .number()
      .int()
      .nonnegative()
      .max(24 * 1024 * 1024),
    sourceMessageId: optionalIdentifier,
  })
  .strict();

const foregroundComposeAttachmentSchema = foregroundComposeAssetSchema
  .extend({ isInline: z.literal(false) })
  .strict();

const foregroundComposeInlineImageSchema = foregroundComposeAssetSchema
  .extend({
    contentId: z.string().trim().min(1).max(998),
    isInline: z.literal(true),
  })
  .strict();

export const foregroundSnapshotSchema = z
  .object({
    calendar: calendarWorkspaceSchema.optional(),
    capabilities: z.array(assistantCapabilitySchema).max(7),
    draftId: optionalIdentifier,
    draftRevision: z.number().int().nonnegative().optional(),
    exchangeId: z.uuid(),
    expiresAt: z.number().int().positive(),
    generation: z.number().int().positive(),
    query: z.string().trim().max(500).optional(),
    selectedMessageId: optionalIdentifier,
    selectedThreadId: optionalIdentifier,
    tabId: z.string().trim().min(1).max(128),
    view: workspaceViewSchema.optional(),
    workspace: z.enum(["mail", "calendar"]).optional(),
  })
  .strip();

export type ForegroundSnapshot = z.infer<typeof foregroundSnapshotSchema>;

export const foregroundComposeDraftSchema = z
  .object({
    attachments: z.array(foregroundComposeAttachmentSchema).max(100),
    baseRevision: optionalIdentifier,
    bcc: optionalText,
    bodyHtml: z.string().max(100_000),
    bodyText: optionalText,
    cc: optionalText,
    draftAnchor: composeDraftAnchorSchema.nullable().optional(),
    draftId: z.string().trim().min(1).max(256),
    draftRevision: z.number().int().nonnegative(),
    followUpReminder: followUpReminderIntentSchema.nullable().optional(),
    inlineImages: z.array(foregroundComposeInlineImageSchema).max(100),
    messageId: optionalIdentifier,
    providerDraftId: z.string().trim().min(1).max(256).optional(),
    replyContext: z
      .object({
        messageHeaderId: z.string().trim().min(1).max(998).optional(),
        references: z.array(z.string().trim().min(1).max(998)).max(100),
        threadId: z.string().trim().min(1).max(256),
      })
      .strict()
      .nullable()
      .optional(),
    sendOperationId: z.uuid().optional(),
    sendUncertain: z.boolean().optional(),
    senderAddress: z.string().trim().optional(),
    senderName: composeSenderNameSchema.optional(),
    subject: optionalText,
    to: optionalText,
  })
  .strict();

const workspaceResultSchema = z
  .object({
    calendar: calendarWorkspaceSchema.optional(),
    draft: foregroundComposeDraftSchema.optional(),
    draftId: optionalIdentifier,
    draftRevision: z.number().int().nonnegative().optional(),
    generation: z.number().int().positive(),
    mailboxId: z.string().trim().min(1).max(128),
    query: z.string().trim().max(500).optional(),
    selectedMessageId: optionalIdentifier,
    selectedThreadId: optionalIdentifier,
    view: workspaceViewSchema.optional(),
    workspace: z.enum(["mail", "calendar"]).optional(),
  })
  .strict();

export const getWorkspaceInputSchema = z.object({}).strict();
export const getWorkspaceOutputSchema = workspaceResultSchema;

export const navigateInputSchema = z
  .object({
    messageId: optionalIdentifier,
    query: z.string().trim().max(500).optional(),
    threadId: optionalIdentifier,
    view: navigableWorkspaceViewSchema.optional(),
  })
  .strict();
export const navigateOutputSchema = workspaceResultSchema;

export const navigateCalendarInputSchema = z
  .object({
    calendarId: optionalIdentifier,
    connectionId: optionalIdentifier,
    date: calendarDateSchema.optional(),
    eventId: optionalIdentifier,
    timeZone: calendarTimeZoneSchema.optional(),
    view: calendarViewSchema.optional(),
  })
  .strict()
  .refine(
    (input) =>
      input.eventId === undefined ||
      (input.connectionId !== undefined && input.calendarId !== undefined),
    "An event destination needs its account and calendar."
  );
export const navigateCalendarOutputSchema = workspaceResultSchema;

export const workspacePanelSchema = z.enum([
  "mail-search",
  "command-palette",
  "keyboard-shortcuts",
  "reminders",
  "new-calendar-event",
  "snooze",
]);
export type WorkspacePanel = z.infer<typeof workspacePanelSchema>;

const visualSettingsTabSchema = z.enum([
  "overview",
  "appearance",
  "ai",
  "reading",
  "shortcuts",
  "privacy",
  "account",
  "billing",
  "organization",
  "mailboxes",
  "connectors",
]);

export const openPanelInputSchema = z
  .object({
    panel: z.enum([...workspacePanelSchema.options, "settings"]),
    tab: visualSettingsTabSchema.optional(),
    threadId: optionalIdentifier,
  })
  .strict()
  .refine(
    ({ panel, tab, threadId }) =>
      (panel === "snooze" ? threadId !== undefined : threadId === undefined) &&
      (panel === "settings" || tab === undefined),
    "Snooze needs a threadId. Only Settings takes a tab."
  );

export const openPanelOutputSchema = z
  .object({
    generation: z.number().int().positive(),
    status: z.enum(["opened", "opening"]),
  })
  .strict();

const composeFieldsSchema = foregroundComposeDraftSchema.pick({
  bcc: true,
  bodyText: true,
  cc: true,
  senderAddress: true,
  subject: true,
  to: true,
});

export const openComposeInputSchema = composeFieldsSchema;
export const openComposeOutputSchema = z
  .object({
    draftId: z.string().trim().min(1).max(256),
    draftRevision: z.number().int().nonnegative(),
    generation: z.number().int().positive(),
  })
  .strict();

export const openInlineComposeInputSchema = z
  .object({
    action: z.enum(["reply", "reply-all", "forward"]),
    bodyText: optionalText,
    messageId: z.string().trim().min(1).max(256),
    threadId: z.string().trim().min(1).max(256),
  })
  .strict();
export const openInlineComposeOutputSchema = openComposeOutputSchema;

export const editComposeInputSchema = composeFieldsSchema
  .extend({
    draftId: z.string().trim().min(1).max(256),
    expectedDraftRevision: z.number().int().nonnegative(),
  })
  .strict();
export const editComposeOutputSchema = openComposeOutputSchema;

export const saveComposeDraftInputSchema = z
  .object({ draft: foregroundComposeDraftSchema })
  .strict();
export const saveComposeDraftOutputSchema = z
  .object({
    attachments: z.array(foregroundComposeAttachmentSchema).optional(),
    baseRevision: optionalIdentifier,
    draftId: z.string().trim().min(1).max(256),
    draftRevision: z.number().int().nonnegative(),
    inlineImages: z.array(foregroundComposeInlineImageSchema).optional(),
    messageId: z.string().trim().min(1).max(256).optional(),
    providerDraftId: z.string().trim().min(1).max(256),
    status: z.literal("draft_saved"),
  })
  .strict();

export const sendMailInputSchema = z
  .object({ draft: foregroundComposeDraftSchema })
  .strict();
const sendMailReceiptSchema = z.object({
  draftId: z.string().trim().min(1).max(256),
  draftRevision: z.number().int().nonnegative(),
  id: z.string().trim().min(1).max(256),
});

export const sendMailOutputSchema = z.discriminatedUnion("status", [
  sendMailReceiptSchema
    .extend({
      status: z.literal("sent"),
      threadId: z.string().trim().min(1).max(256).optional(),
    })
    .strict(),
  sendMailReceiptSchema
    .extend({
      sendOperationId: z.uuid(),
      status: z.literal("held"),
      undoUntil: z.iso.datetime(),
    })
    .strict(),
]);

export const calendarToolErrorSchema = z.object({
  error: z.string(),
  status: z.literal("error"),
});
export const calendarListToolResultSchema = z.object({
  accounts: z.array(calendarAccountSchema),
  calendars: z.array(calendarSummarySchema),
  fetchedAt: z.iso.datetime(),
  status: z.literal("success"),
});
const calendarListReviewSchema = calendarListToolResultSchema.extend({
  accounts: z.array(calendarAccountBaseSchema),
});
export const calendarEventsToolResultSchema = z.object({
  events: z.array(calendarEventSchema),
  fetchedAt: z.iso.datetime(),
  status: z.literal("success"),
});
export const calendarEventToolResultSchema = z.object({
  event: calendarEventSchema,
  fetchedAt: z.iso.datetime(),
  status: z.literal("success"),
});

export const calendarWriteInputSchemas = {
  create_calendar_event: calendarCreateInputSchema.omit({ operationId: true }),
  delete_calendar_event: calendarDeleteInputSchema,
  respond_to_calendar_event: calendarRespondInputSchema,
  update_calendar_event: calendarUpdateInputSchema,
} as const;
export type CalendarWriteToolName = keyof typeof calendarWriteInputSchemas;
export const calendarWriteToolNames = Object.keys(calendarWriteInputSchemas);
export const quieterActionInputSchema = z.strictObject({
  action: z.string().min(1),
  input: z.record(z.string(), z.unknown()).default({}),
});
export const quieterChangeInputSchema = z.strictObject({
  action: z.string().min(1),
  reviewId: z.string().min(1),
});
export const quieterActionReviewSchema = z.strictObject({
  action: z.string(),
  description: z.string(),
  digest: z.string(),
  effect: z.enum(["write", "send", "delete", "bulk_delete", "automation"]),
  preview: z.unknown(),
  reviewId: z.string(),
  status: z.literal("review_required"),
});
export type QuieterActionReview = z.infer<typeof quieterActionReviewSchema>;
export const quieterChangeReceiptSchema = z.object({
  action: z.string(),
  mailboxId: z.string().optional(),
  result: z.unknown(),
  status: z.literal("applied"),
});
export const quieterActionErrorSchema = z.object({
  error: z.string(),
  status: z.literal("error"),
});

export const resolveQuieterActionReview = ({
  input,
  transcript,
}: {
  input: unknown;
  transcript: UIMessage[];
}): (QuieterActionReview & { input: Record<string, unknown> }) | undefined => {
  const command = quieterChangeInputSchema.safeParse(input);
  const part = transcript
    .at(-1)
    ?.parts.find(
      (candidate) =>
        candidate.type === "tool-quieter_preview_change" &&
        isToolUIPart(candidate) &&
        candidate.toolCallId === command.data?.reviewId &&
        candidate.state === "output-available"
    );
  const review = quieterActionReviewSchema.safeParse(
    part !== undefined &&
      isToolUIPart(part) &&
      part.state === "output-available"
      ? part.output
      : undefined
  );
  const prepared = quieterActionInputSchema.safeParse(
    part !== undefined && isToolUIPart(part) ? part.input : undefined
  );
  return command.success &&
    prepared.success &&
    review.success &&
    prepared.data.action === command.data.action &&
    review.data.action === command.data.action &&
    review.data.reviewId === command.data.reviewId
    ? { ...review.data, input: prepared.data.input }
    : undefined;
};

export const mutatingChatToolNames = [
  "connector_write",
  "linear_write",
  "modify_mail",
  "modify_mail_batch",
  "quieter_change",
  "save_compose_draft",
  "send_mail",
  ...calendarWriteToolNames,
];

export const modifyMailActionSchema = z.enum([
  "mark_read",
  "mark_unread",
  "star",
  "unstar",
  "trash",
  "untrash",
]);

export const modifyMailInputSchema = z.object({
  action: modifyMailActionSchema.meta({
    description: "Mailbox action to apply.",
  }),
  id: z.string().trim().min(1).max(256).meta({
    description: "Gmail message id or thread id, depending on target.",
  }),
  target: z.enum(["message", "thread"]).meta({
    description: "Whether id refers to a message or a thread.",
  }),
});

export const modifyMailBatchInputSchema = z.strictObject({
  action: modifyMailActionSchema.meta({
    description: "Mailbox action to apply.",
  }),
  ids: z.array(z.string().trim().min(1).max(256)).min(1).max(50).meta({
    description: "Exact message IDs or thread IDs returned by mailbox tools.",
  }),
  target: z.enum(["message", "thread"]).meta({
    description: "Whether IDs refer to messages or threads.",
  }),
});

export type MailMutationReview = {
  action: z.infer<typeof modifyMailActionSchema>;
  count: number;
  destructive: boolean;
  ids: string[];
  target: "message" | "thread";
};

export const resolveMailMutationReview = ({
  input,
  toolName,
}: {
  input: unknown;
  toolName: string;
}): MailMutationReview | undefined => {
  let parsed;
  if (toolName === "modify_mail") {
    parsed = modifyMailInputSchema.safeParse(input);
  } else if (toolName === "modify_mail_batch") {
    parsed = modifyMailBatchInputSchema.safeParse(input);
  }
  if (parsed === undefined || !parsed.success) {
    return undefined;
  }
  const ids = "ids" in parsed.data ? parsed.data.ids : [parsed.data.id];
  return {
    action: parsed.data.action,
    count: ids.length,
    destructive: parsed.data.action === "trash",
    ids,
    target: parsed.data.target,
  };
};

const approvalRequiredToolNames = [
  "delete_calendar_event",
  "quieter_change",
  "send_mail",
] as const;

export const isDestructiveConnectedToolName = (toolName: string) =>
  /(?:^|[_:-])(?:delete|destroy|drop|purge|wipe|reset|remove)(?:[_:-]|$)/iu.test(
    toolName
  );

export const requiresChatToolApproval = ({
  input,
  toolName,
}: {
  toolName: string;
  input: unknown;
}) => {
  if (approvalRequiredToolNames.some((candidate) => candidate === toolName)) {
    return true;
  }
  if (toolName === "connector_write" || toolName === "linear_write") {
    const command = z.object({ toolName: z.string() }).safeParse(input);
    return (
      command.success && isDestructiveConnectedToolName(command.data.toolName)
    );
  }
  return resolveMailMutationReview({ input, toolName })?.destructive === true;
};

const linearConnectionReviewSchema = z.object({
  account: z.string().nullable(),
  connectionId: z.string().min(1),
  workspace: z.string().nullable(),
});
export type LinearToolReview = z.infer<typeof linearConnectionReviewSchema>;

const connectorConnectionReviewSchema = linearConnectionReviewSchema.extend({
  provider: z.string().min(1),
});
export type ConnectorWriteReview = z.infer<
  typeof connectorConnectionReviewSchema
>;

export const resolveConnectorWriteReview = (input: {
  input: unknown;
  transcript: readonly UIMessage[];
}): ConnectorWriteReview | undefined => {
  const proposed = z
    .object({
      connectionId: z.string().min(1),
      provider: z.string().min(1),
      toolName: z.string().min(1),
    })
    .safeParse(input.input);
  if (!proposed.success) {
    return undefined;
  }
  for (const message of input.transcript.toReversed()) {
    for (const part of message.parts.toReversed()) {
      if (
        part.type !== "tool-connector_list_tools" ||
        part.state !== "output-available"
      ) {
        continue;
      }
      const result = z
        .object({
          connection: connectorConnectionReviewSchema,
          status: z.literal("success"),
          tools: z.array(
            z.object({ effect: z.enum(["read", "write"]), name: z.string() })
          ),
        })
        .safeParse(part.output);
      if (
        result.success &&
        result.data.connection.connectionId === proposed.data.connectionId &&
        result.data.connection.provider === proposed.data.provider &&
        result.data.tools.some(
          (descriptor) =>
            descriptor.name === proposed.data.toolName &&
            descriptor.effect === "write"
        )
      ) {
        return result.data.connection;
      }
    }
  }
  return undefined;
};

export const resolveLinearToolReview = (input: {
  input: unknown;
  transcript: readonly UIMessage[];
}): LinearToolReview | undefined => {
  const proposed = z
    .object({ connectionId: z.string(), toolName: z.string() })
    .safeParse(input.input);
  if (!proposed.success) {
    return undefined;
  }
  for (const message of input.transcript.toReversed()) {
    for (const part of message.parts.toReversed()) {
      if (
        part.type !== "tool-linear_list_tools" ||
        part.state !== "output-available"
      ) {
        continue;
      }
      const result = z
        .object({
          connection: linearConnectionReviewSchema,
          status: z.literal("success"),
          tools: z.array(z.object({ name: z.string() })),
        })
        .safeParse(part.output);
      if (
        result.success &&
        result.data.connection.connectionId === proposed.data.connectionId &&
        result.data.tools.some(
          (descriptor) => descriptor.name === proposed.data.toolName
        )
      ) {
        return result.data.connection;
      }
    }
  }
  return undefined;
};

export const isCalendarWriteToolName = (
  name: string
): name is CalendarWriteToolName =>
  Object.hasOwn(calendarWriteInputSchemas, name);

export type CalendarWriteReview = {
  account: Pick<CalendarAccount, "email" | "id" | "name">;
  calendar: CalendarSummary;
  previousEvent?: CalendarEvent;
  scope: "event" | "occurrence" | "series";
  time: CalendarEventTime;
  title: string;
};

export const resolveCalendarWriteReview = ({
  input,
  toolName,
  transcript,
}: {
  input: unknown;
  toolName: CalendarWriteToolName;
  transcript: readonly { parts: readonly unknown[] }[];
}): CalendarWriteReview | undefined => {
  const command = calendarWriteInputSchemas[toolName].safeParse(input);
  if (!command.success) {
    return undefined;
  }
  const parts = transcript.flatMap((message) => message.parts);
  let account: CalendarWriteReview["account"] | undefined;
  let calendar: CalendarSummary | undefined;
  let previousEvent: CalendarEvent | undefined;
  for (const part of parts) {
    if (
      typeof part !== "object" ||
      part === null ||
      Reflect.get(part, "state") !== "output-available"
    ) {
      continue;
    }
    if (Reflect.get(part, "type") === "tool-list_calendars") {
      const listed = calendarListReviewSchema.safeParse(
        Reflect.get(part, "output")
      );
      if (listed.success) {
        account =
          listed.data.accounts.find(
            (candidate) => candidate.id === command.data.connectionId
          ) ?? account;
        calendar =
          listed.data.calendars.find(
            (candidate) =>
              candidate.connectionId === command.data.connectionId &&
              candidate.calendarId === command.data.calendarId
          ) ?? calendar;
      }
    }
    if (
      Reflect.get(part, "type") === "tool-get_calendar_event" &&
      "eventId" in command.data
    ) {
      const read = calendarEventToolResultSchema.safeParse(
        Reflect.get(part, "output")
      );
      if (
        read.success &&
        read.data.event.connectionId === command.data.connectionId &&
        read.data.event.calendarId === command.data.calendarId &&
        read.data.event.eventId === command.data.eventId &&
        read.data.event.version === command.data.version
      ) {
        previousEvent = read.data.event;
      }
    }
  }
  if (account === undefined || calendar === undefined) {
    return undefined;
  }
  if ("event" in command.data) {
    return {
      account,
      calendar,
      scope: command.data.event.recurrence.length > 0 ? "series" : "event",
      time: command.data.event.time,
      title: command.data.event.title,
    };
  }
  if (previousEvent === undefined) {
    return undefined;
  }
  const changes =
    toolName === "update_calendar_event"
      ? calendarUpdateInputSchema.parse(input).changes
      : undefined;
  let scope: CalendarWriteReview["scope"] = "event";
  if (previousEvent.recurringEventId !== undefined) {
    scope = "occurrence";
  } else if (previousEvent.recurrence.length > 0) {
    scope = "series";
  }
  return {
    account,
    calendar,
    previousEvent,
    scope,
    time: changes?.time ?? previousEvent.time,
    title: changes?.title ?? previousEvent.title,
  };
};

export type ForegroundServerToolsContext = {
  saveComposeDraft: (
    input: {
      draft: z.infer<typeof foregroundComposeDraftSchema>;
      toolCallId: string;
    },
    signal?: AbortSignal
  ) => Promise<z.infer<typeof saveComposeDraftOutputSchema>>;
  sendMail: (
    input: {
      draft: z.infer<typeof foregroundComposeDraftSchema>;
      toolCallId: string;
    },
    signal?: AbortSignal
  ) => Promise<z.infer<typeof sendMailOutputSchema>>;
};

export const foregroundToolRegistry = {
  edit_compose: {
    capability: "edit_compose",
    label: "Edit draft",
    location: "client",
    risk: "workspace" as const,
  },
  get_workspace: {
    capability: "navigate",
    label: "Read workspace",
    location: "client",
    risk: "read" as const,
  },
  navigate: {
    capability: "navigate",
    label: "Navigate workspace",
    location: "client",
    risk: "workspace" as const,
  },
  navigate_calendar: {
    capability: "navigate",
    label: "Navigate calendar",
    location: "client",
    risk: "workspace" as const,
  },
  open_compose: {
    capability: "compose",
    label: "Open draft",
    location: "client",
    risk: "workspace" as const,
  },
  open_inline_compose: {
    capability: "compose",
    label: "Open conversation draft",
    location: "client",
    risk: "workspace" as const,
  },
  open_panel: {
    capability: "navigate",
    label: "Open app panel",
    location: "client",
    risk: "workspace" as const,
  },
  save_compose_draft: {
    capability: "save_draft",
    label: "Save draft",
    location: "server",
    risk: "persistent" as const,
  },
  send_mail: {
    capability: "send_mail",
    label: "Send email",
    location: "server",
    risk: "send" as const,
  },
} as const;

export const foregroundClientToolNames = [
  "get_workspace",
  "navigate",
  "navigate_calendar",
  "open_compose",
  "open_inline_compose",
  "open_panel",
  "edit_compose",
] as const;

export type ForegroundClientToolName =
  (typeof foregroundClientToolNames)[number];

export const isForegroundClientToolName = (
  name: string
): name is ForegroundClientToolName =>
  foregroundClientToolNames.some((toolName) => toolName === name);

export const createForegroundClientTools = (): ToolSet => ({
  edit_compose: tool({
    description:
      "Edit an already open compose draft, including an inline conversation reply or forward. Include its current draftId and expectedDraftRevision. bodyText replaces the authored message while retaining its existing conversation quote and signature. This only edits the visible draft and never saves or sends it.",
    inputSchema: editComposeInputSchema,
    outputSchema: editComposeOutputSchema,
  }),
  get_workspace: tool({
    description:
      "Read the current visible workspace. Calendar includes its displayed date, view, time zone, visible calendars and selected event. Mail includes its route, selection and open draft revision.",
    inputSchema: getWorkspaceInputSchema,
    outputSchema: getWorkspaceOutputSchema,
  }),
  navigate: tool({
    description:
      "Open Mail and show a view, a conversation, or search results for query. Pass an empty object to restore the retained Mail selection. This preserves Calendar's independent state and does not change mail.",
    inputSchema: navigateInputSchema,
    outputSchema: navigateOutputSchema,
  }),
  navigate_calendar: tool({
    description:
      "Open Calendar and optionally navigate its displayed date, view, time zone or a known event. Pass an empty object to restore the retained Calendar selection. Use account, calendar and event IDs from calendar tools. This preserves the retained Mail selection and never changes events.",
    inputSchema: navigateCalendarInputSchema,
    outputSchema: navigateCalendarOutputSchema,
  }),
  open_compose: tool({
    description:
      "Open an unsaved editable compose draft in the visible workspace. This never saves or sends mail.",
    inputSchema: openComposeInputSchema,
    outputSchema: openComposeOutputSchema,
  }),
  open_inline_compose: tool({
    description:
      "Open an inline reply, reply-all or forward in a known conversation. Read the thread first and use its threadId and the source messageId. The composer derives recipients, subject, quoted content, attachments and reply metadata from that message. Pass bodyText to fill in the authored message as the composer opens. If a saved draft already exists for the message, omit bodyText to open it for review. Read and edit it only when the user asks to change that draft. This never saves or sends mail.",
    inputSchema: openInlineComposeInputSchema,
    outputSchema: openInlineComposeOutputSchema,
  }),
  open_panel: tool({
    description:
      "Show an existing app control so the user can interact with it. Mail search opens the search field, reminders opens the reminders sidebar, new-calendar-event opens the unsaved event editor, and snooze opens the scheduling dialog for the visible conversation. For snooze, pass the threadId of the intended conversation from get_workspace or mail tools. Command palette and keyboard shortcuts show app controls. Settings navigates to the selected tab after this chat response, so use it as the final tool call. Opening a panel does not submit a form or change a setting.",
    inputSchema: openPanelInputSchema,
    outputSchema: openPanelOutputSchema,
  }),
});

export const createForegroundServerTools = (
  context: ForegroundServerToolsContext
): ToolSet => ({
  save_compose_draft: tool({
    description:
      "Save this exact visible compose draft. If it has attachments or inline images, ask the user to save it from the composer instead.",
    execute: async ({ draft }, { abortSignal, toolCallId }) =>
      await context.saveComposeDraft({ draft, toolCallId }, abortSignal),
    inputSchema: saveComposeDraftInputSchema,
    outputSchema: saveComposeDraftOutputSchema,
  }),
  send_mail: tool({
    description:
      "Request the user’s confirmation to send the exact current visible draft and revision. Read the workspace first. A held result means delivery is pending and can be undone. If it has attachments or inline images, ask the user to send it from the composer instead.",
    execute: async ({ draft }, { abortSignal, toolCallId }) =>
      await context.sendMail({ draft, toolCallId }, abortSignal),
    inputSchema: sendMailInputSchema,
    outputSchema: sendMailOutputSchema,
  }),
});
