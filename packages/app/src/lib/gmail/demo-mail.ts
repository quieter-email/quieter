import {
  createDemoActions,
  createDemoComposeActions,
  reconcileDemoSnoozes,
} from "@quieter/app/lib/demo-mail/actions";
import type {
  DemoSnoozeSchedule,
  DemoSnoozeStore,
} from "@quieter/app/lib/demo-mail/actions";
import { createDemoMessage as createMessage } from "@quieter/app/lib/demo-mail/fixtures";
import {
  getDemoMailThread,
  listDemoMail,
} from "@quieter/app/lib/demo-mail/queries";
import {
  isMessageInMailbox,
  isMessageUnread,
  MAILBOX_LABELS,
} from "@quieter/app/lib/mail";
import type {
  MailLabelListItem,
  ListMessagesPageResult,
  MessageInspectorResult,
  MessageListItem,
  ThreadMessagesResult,
} from "@quieter/app/lib/mail";
import { getUnreadInboxQueryKey } from "@quieter/app/lib/mail/inbox-query/keys";
import { getMailboxThreadQueriesKey } from "@quieter/app/lib/mail/thread-query-keys";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import {
  DEMO_FIXTURE_ATTACHMENT_PREFIX,
  DEMO_MAILBOX_ID,
  LANDING_DEMO_MAILBOX_ID,
} from "@quieter/app/lib/sandbox-mailbox";
import type { MailListCategory } from "@quieter/mail/data-plane";
import { getMailboxCapabilities } from "@quieter/mail/data-plane";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import type { RouterOutputs } from "@quieter/orpc";
import type { QueryClient } from "@tanstack/react-query";

export {
  DEMO_MAILBOX_ID,
  LANDING_DEMO_MAILBOX_ID,
} from "@quieter/app/lib/sandbox-mailbox";

const DEMO_EMAIL_ADDRESS = "inbox@quieter.com";

const DEMO_MAIL_STORAGE_KEY = "quieter:demo-mail-state";
const DEMO_MAIL_STATE_VERSION = 6;

type DemoMailState = {
  rules?: RouterOutputs["mail"]["listManagedRules"];
  snoozes?: Partial<Record<string, DemoSnoozeSchedule>>;
  version: number;
  messages: MessageListItem[];
};

let landingDemoState: DemoMailState | null = null;

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const attachment = (
  fileName: string,
  mimeType: string,
  size: number,
  id = fileName
) => ({
  attachmentId: `${DEMO_FIXTURE_ATTACHMENT_PREFIX}${id}`,
  fileName,
  mimeType,
  size,
});

const createInitialDemoState = (): DemoMailState => ({
  messages: [
    createMessage("demo-stripe-1", {
      attachments: [attachment("april-payouts.csv", "text/csv", 184_320)],
      bodyHtml:
        "<p>Your April payout reconciliation is ready.</p><p>There are two failed transfers that need review before the end of the week. The CSV includes the payout IDs, transfer amounts, and current retry status.</p>",
      bodyText:
        "Your April payout reconciliation is ready.\n\nThere are two failed transfers that need review before the end of the week. The CSV includes the payout IDs, transfer amounts, and current retry status.",
      date: daysAgo(0.08),
      from: "Stripe <notifications@stripe.com>",
      isImportant: true,
      isUnread: true,
      labelIds: [MAILBOX_LABELS.inbox, "UNREAD", "Label_Finance"],
      snippet:
        "Your April payout reconciliation is ready. There are two failed transfers that need review before the end of the week.",
      subject: "April payout reconciliation",
      threadAttachmentCount: 1,
      threadMessageCount: 1,
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-github-1", {
      attachments: [attachment("ci-failure-log.txt", "text/plain", 42_880)],
      bodyHtml:
        "<p>The workflow <strong>web / typecheck</strong> failed on pull request #184.</p><p>The failing package is <code>@quieter/web</code>. The attached log includes the full compiler output.</p>",
      bodyText:
        "The workflow web / typecheck failed on pull request #184.\n\nThe failing package is @quieter/web. The attached log includes the full compiler output.",
      date: daysAgo(0.2),
      from: "GitHub <notifications@github.com>",
      isUnread: true,
      labelIds: [MAILBOX_LABELS.inbox, "UNREAD", "Label_Product"],
      snippet:
        "The workflow web / typecheck failed on pull request #184. The failing package is @quieter/web.",
      subject: "[quieter] web / typecheck failed",
      threadAttachmentCount: 1,
      threadMessageCount: 1,
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-linear-1", {
      bodyHtml:
        "<p>Alex mentioned you in <strong>QTR-312 Demo mode fixture coverage</strong>.</p><p>Can we include at least one threaded conversation, a couple of attachments, and a sent reply so the walkthrough feels realistic?</p>",
      bodyText:
        "Alex mentioned you in QTR-312 Demo mode fixture coverage.\n\nCan we include at least one threaded conversation, a couple of attachments, and a sent reply so the walkthrough feels realistic?",
      date: daysAgo(0.34),
      from: "Linear <notifications@linear.app>",
      isUnread: true,
      labelIds: [MAILBOX_LABELS.inbox, "UNREAD", "Label_Product"],
      snippet:
        "Alex mentioned you in QTR-312 Demo mode fixture coverage. Can we include at least one threaded conversation?",
      subject: "Mentioned in QTR-312 Demo mode fixture coverage",
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-thread-notion-1", {
      bodyHtml:
        "<p>Hi everyone,</p><p>I drafted the customer onboarding checklist in Notion. The sections that still need owner names are highlighted in yellow.</p>",
      bodyText:
        "Hi everyone,\n\nI drafted the customer onboarding checklist in Notion. The sections that still need owner names are highlighted in yellow.",
      date: daysAgo(0.92),
      from: "Mara Quill <mara@notion.so>",
      isImportant: true,
      labelIds: [MAILBOX_LABELS.inbox],
      snippet:
        "I drafted the customer onboarding checklist in Notion. The sections that still need owner names are highlighted.",
      subject: "Onboarding checklist draft",
      threadId: "demo-thread-onboarding",
      threadMessageCount: 3,
      to: `quieter <${DEMO_EMAIL_ADDRESS}>, Theo Byte <theo@figma.com>`,
    }),
    createMessage("demo-thread-notion-2", {
      bodyHtml:
        "<p>Looks good. I added the lifecycle emails and moved the workspace invite step earlier.</p><p>Theo, can you check the screenshots before we share it?</p>",
      bodyText:
        "Looks good. I added the lifecycle emails and moved the workspace invite step earlier.\n\nTheo, can you check the screenshots before we share it?",
      date: daysAgo(0.75),
      from: DEMO_EMAIL_ADDRESS,
      labelIds: [MAILBOX_LABELS.sent],
      snippet:
        "Looks good. I added the lifecycle emails and moved the workspace invite step earlier.",
      subject: "Re: Onboarding checklist draft",
      threadId: "demo-thread-onboarding",
      threadMessageCount: 3,
      to: "Mara Quill <mara@notion.so>, Theo Byte <theo@figma.com>",
    }),
    createMessage("demo-thread-notion-3", {
      attachments: [
        attachment("onboarding-screenshots.zip", "application/zip", 3_900_000),
      ],
      bodyHtml:
        "<p>I checked the screenshots and replaced the two stale workspace shots. The archive has desktop and mobile exports.</p>",
      bodyText:
        "I checked the screenshots and replaced the two stale workspace shots. The archive has desktop and mobile exports.",
      date: daysAgo(0.58),
      from: "Theo Byte <theo@figma.com>",
      isUnread: true,
      labelIds: [MAILBOX_LABELS.inbox, "UNREAD", "Label_Product"],
      snippet:
        "I checked the screenshots and replaced the two stale workspace shots. The archive has desktop and mobile exports.",
      subject: "Re: Onboarding checklist draft",
      threadAttachmentCount: 1,
      threadId: "demo-thread-onboarding",
      threadMessageCount: 3,
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-deploy-1", {
      bodyHtml:
        "<p>Your preview deployment is ready.</p><p><strong>quieter-web-git-demo-mode</strong> built successfully and is available for review.</p>",
      bodyText:
        "Your preview deployment is ready.\n\nquieter-web-git-demo-mode built successfully and is available for review.",
      date: daysAgo(1.16),
      from: "Vercel <notifications@vercel.com>",
      labelIds: [MAILBOX_LABELS.inbox, "Label_Product"],
      snippet:
        "Your preview deployment is ready. quieter-web-git-demo-mode built successfully and is available for review.",
      subject: "Preview deployment ready",
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-slack-1", {
      bodyHtml:
        "<p>You have 4 unread mentions in <strong>#product</strong>.</p><p>The most recent thread is about the new mailbox switcher behavior.</p>",
      bodyText:
        "You have 4 unread mentions in #product.\n\nThe most recent thread is about the new mailbox switcher behavior.",
      date: daysAgo(1.8),
      from: "Slack <notifications@slack.com>",
      labelIds: [MAILBOX_LABELS.inbox],
      snippet:
        "You have 4 unread mentions in #product. The most recent thread is about the new mailbox switcher behavior.",
      subject: "New mentions in #product",
      to: DEMO_EMAIL_ADDRESS,
      unsubscribeMailto: "mailto:unsubscribe@slack.com?subject=unsubscribe",
    }),
    createMessage("demo-openai-1", {
      attachments: [
        attachment("usage-summary.pdf", "application/pdf", 612_400),
      ],
      bodyHtml:
        "<p>Your weekly usage summary is attached.</p><p>Token volume increased 18% week over week, mostly from background classification jobs.</p>",
      bodyText:
        "Your weekly usage summary is attached.\n\nToken volume increased 18% week over week, mostly from background classification jobs.",
      date: daysAgo(2.25),
      from: "OpenAI <support@openai.com>",
      isImportant: true,
      labelIds: [MAILBOX_LABELS.inbox, "Label_Finance"],
      snippet:
        "Your weekly usage summary is attached. Token volume increased 18% week over week.",
      subject: "Weekly usage summary",
      threadAttachmentCount: 1,
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-shopify-1", {
      bodyHtml:
        "<p>The quieter swag test order shipped today.</p><p>Tracking usually appears within 24 hours after the carrier scan.</p>",
      bodyText:
        "The quieter swag test order shipped today.\n\nTracking usually appears within 24 hours after the carrier scan.",
      date: daysAgo(2.9),
      from: "Shopify <orders@shopify.com>",
      labelIds: [MAILBOX_LABELS.inbox],
      snippet:
        "The quieter swag test order shipped today. Tracking usually appears within 24 hours.",
      subject: "Your test order shipped",
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-airtable-1", {
      attachments: [
        attachment(
          "research-export.xlsx",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          1_240_000
        ),
      ],
      bodyHtml:
        "<p>Here is the latest research export from Airtable. I filtered it down to accounts with active pilot conversations.</p>",
      bodyText:
        "Here is the latest research export from Airtable. I filtered it down to accounts with active pilot conversations.",
      date: daysAgo(3.3),
      from: "Nova Reed <nova@airtable.com>",
      labelIds: [MAILBOX_LABELS.inbox, "Label_Clients"],
      snippet:
        "Here is the latest research export from Airtable. I filtered it down to active pilot conversations.",
      subject: "Pilot account research export",
      threadAttachmentCount: 1,
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-dropbox-1", {
      bodyHtml:
        "<p>Milo shared the Q2 launch folder with you. It contains the press screenshots, brand exports, and customer quote approvals.</p>",
      bodyText:
        "Milo shared the Q2 launch folder with you. It contains the press screenshots, brand exports, and customer quote approvals.",
      date: daysAgo(4.1),
      from: "Dropbox <no-reply@dropbox.com>",
      isImportant: true,
      labelIds: [MAILBOX_LABELS.inbox],
      snippet:
        "Milo shared the Q2 launch folder with you. It contains the press screenshots, brand exports, and approvals.",
      subject: "Q2 launch folder shared with you",
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-zoom-1", {
      attachments: [
        attachment("customer-call-transcript.vtt", "text/vtt", 98_500),
      ],
      bodyHtml:
        "<p>Your call recording is ready.</p><p>The transcript includes action items from the customer call with Rabbit Hole Labs.</p>",
      bodyText:
        "Your call recording is ready.\n\nThe transcript includes action items from the customer call with Rabbit Hole Labs.",
      date: daysAgo(4.7),
      from: "Zoom <no-reply@zoom.us>",
      labelIds: [MAILBOX_LABELS.inbox, "Label_Clients"],
      snippet:
        "Your cloud recording is ready. The transcript includes action items from the customer call.",
      subject: "Call recording: Rabbit Hole Labs sync",
      threadAttachmentCount: 1,
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-anthropic-1", {
      bodyHtml:
        "<p>Your workspace security report is ready. No high severity issues were detected in the last 7 days.</p>",
      bodyText:
        "Your workspace security report is ready. No high severity issues were detected in the last 7 days.",
      date: daysAgo(5.2),
      from: "Anthropic <notifications@anthropic.com>",
      labelIds: [MAILBOX_LABELS.inbox],
      snippet:
        "Your workspace security report is ready. No high severity issues were detected in the last 7 days.",
      subject: "Workspace security report",
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-draft-1", {
      bodyHtml:
        "<p>Here is the rough plan for the onboarding cleanup. I still need to verify the settings copy before sending.</p>",
      bodyText:
        "Here is the rough plan for the onboarding cleanup. I still need to verify the settings copy before sending.",
      date: daysAgo(0.04),
      draftId: "demo-draft-1",
      from: DEMO_EMAIL_ADDRESS,
      labelIds: [MAILBOX_LABELS.drafts],
      snippet:
        "Here is the rough plan for the onboarding cleanup. I still need to verify the settings copy before sending.",
      subject: "Onboarding cleanup plan",
      to: "Pippa Parker <pippa@figma.com>",
    }),
    createMessage("demo-draft-2", {
      bodyHtml:
        "<p>Thanks for sending the export. I am checking the account notes now and will follow up with the three records that need cleanup.</p>",
      bodyText:
        "Thanks for sending the export. I am checking the account notes now and will follow up with the three records that need cleanup.",
      date: daysAgo(0.12),
      draftId: "demo-draft-2",
      from: DEMO_EMAIL_ADDRESS,
      labelIds: [MAILBOX_LABELS.drafts],
      snippet:
        "Thanks for sending the export. I am checking the account notes now and will follow up with the three records.",
      subject: "Re: Pilot account research export",
      to: "Nova Reed <nova@airtable.com>",
    }),
    createMessage("demo-sent-1", {
      bodyHtml:
        "<p>Thanks, I pushed the final assets into the shared folder and noted the two places that still need legal copy.</p>",
      bodyText:
        "Thanks, I pushed the final assets into the shared folder and noted the two places that still need legal copy.",
      date: daysAgo(0.8),
      from: DEMO_EMAIL_ADDRESS,
      labelIds: [MAILBOX_LABELS.sent],
      scheduledSend: { sendAt: daysAgo(0.8), timeZone: "UTC" },
      snippet:
        "Thanks, I pushed the final assets into the shared folder and noted the two places that still need legal copy.",
      subject: "Re: Launch checklist",
      to: "Milo Stack <milo@resend.com>",
    }),
    createMessage("demo-sent-2", {
      attachments: [attachment("demo-mode-notes.md", "text/markdown", 18_200)],
      bodyHtml:
        "<p>I attached notes from the demo-mode walkthrough. The main gap is richer fixture data for mixed personal and company conversations.</p>",
      bodyText:
        "I attached notes from the demo-mode walkthrough. The main gap is richer fixture data for mixed personal and company conversations.",
      date: daysAgo(1.4),
      from: DEMO_EMAIL_ADDRESS,
      labelIds: [MAILBOX_LABELS.sent],
      snippet:
        "I attached notes from the demo-mode walkthrough. The main gap is richer fixture data.",
      subject: "Demo-mode walkthrough notes",
      threadAttachmentCount: 1,
      to: "Alex Byte <alex@github.com>",
    }),
    createMessage("demo-spam-1", {
      bodyHtml:
        "<p>Congratulations, your account has been selected for a limited reward.</p>",
      bodyText:
        "Congratulations, your account has been selected for a limited reward.",
      date: daysAgo(5.6),
      from: "Special Rewards <promotions@rewards-club.com>",
      labelIds: [MAILBOX_LABELS.spam],
      snippet:
        "Congratulations, your account has been selected for a limited reward.",
      subject: "Limited reward available",
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-spam-2", {
      bodyHtml:
        "<p>Your file transfer is waiting. Open the secure portal to prevent expiration.</p>",
      bodyText:
        "Your file transfer is waiting. Open the secure portal to prevent expiration.",
      date: daysAgo(6.8),
      from: "Secure Transfer <notice@file-delivery-portal.net>",
      labelIds: [MAILBOX_LABELS.spam],
      snippet:
        "Your file transfer is waiting. Open the secure portal to prevent expiration.",
      subject: "Action required: file transfer expires soon",
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-trash-1", {
      bodyHtml:
        "<p>Can we move the old staging notes out of the main workspace?</p>",
      bodyText: "Can we move the old staging notes out of the main workspace?",
      date: daysAgo(7.3),
      from: "Old Notes <notes@dev-notes.internal>",
      labelIds: [MAILBOX_LABELS.trash],
      snippet: "Can we move the old staging notes out of the main workspace?",
      subject: "Old staging notes",
      to: DEMO_EMAIL_ADDRESS,
    }),
    createMessage("demo-trash-2", {
      attachments: [
        attachment("legacy-import.json", "application/json", 264_000),
      ],
      bodyHtml:
        "<p>The legacy import sample is attached. We can delete this once the parser tests are updated.</p>",
      bodyText:
        "The legacy import sample is attached. We can delete this once the parser tests are updated.",
      date: daysAgo(8.9),
      from: "Build Monitor <alerts@ci-status.internal>",
      labelIds: [MAILBOX_LABELS.trash],
      snippet:
        "The legacy import sample is attached. We can delete this once the parser tests are updated.",
      subject: "Legacy import sample",
      threadAttachmentCount: 1,
      to: DEMO_EMAIL_ADDRESS,
    }),
  ],
  version: DEMO_MAIL_STATE_VERSION,
});

const isDemoMailState = (value: unknown): value is DemoMailState => {
  if (!(typeof value === "object" && value !== null)) {
    return false;
  }
  return (
    "version" in value &&
    value.version === DEMO_MAIL_STATE_VERSION &&
    "messages" in value &&
    Array.isArray(value.messages)
  );
};

const readDemoState = (): DemoMailState => {
  if (typeof window === "undefined") {
    return createInitialDemoState();
  }

  const raw = window.localStorage.getItem(DEMO_MAIL_STORAGE_KEY);
  if ((raw ?? "") === "") {
    return createInitialDemoState();
  }

  try {
    const parsed: unknown = JSON.parse(raw ?? "", (key, value: unknown) =>
      (key === "createdAt" || key === "updatedAt") && typeof value === "string"
        ? new Date(value)
        : value
    );
    if (isDemoMailState(parsed)) {
      return parsed;
    }
    return createInitialDemoState();
  } catch {
    return createInitialDemoState();
  }
};

const writeDemoState = (state: DemoMailState) => {
  window.localStorage.setItem(DEMO_MAIL_STORAGE_KEY, JSON.stringify(state));
};

const readLandingDemoState = (): DemoMailState => {
  landingDemoState ??= createInitialDemoState();

  return landingDemoState;
};

const readSandboxState = (mailboxId: string): DemoMailState => {
  if (mailboxId === LANDING_DEMO_MAILBOX_ID) {
    return readLandingDemoState();
  }

  return readDemoState();
};

const writeSandboxState = (mailboxId: string, state: DemoMailState) => {
  if (mailboxId === LANDING_DEMO_MAILBOX_ID) {
    landingDemoState = state;
    return;
  }

  writeDemoState(state);
};

const updateSandboxState = (
  mailboxId: string,
  updater: (state: DemoMailState) => DemoMailState
) => {
  writeSandboxState(mailboxId, updater(readSandboxState(mailboxId)));
};

export const getGmailDemoRuleState = (mailboxId: string) => {
  const state = readSandboxState(mailboxId);
  return {
    messages: state.messages,
    rules: state.rules ?? [],
    saveRules: (rules: RouterOutputs["mail"]["listManagedRules"]) => {
      writeSandboxState(mailboxId, { ...state, rules });
    },
  };
};

const invalidateSandboxMail = async (
  queryClient: QueryClient,
  mailboxId: string
) => {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: ["messages", mailboxId],
      refetchType: "all",
    }),
    queryClient.invalidateQueries({
      queryKey: getMailboxThreadQueriesKey(mailboxId),
      refetchType: "all",
    }),
    queryClient.invalidateQueries({
      queryKey: ["mail-retained-conversation", mailboxId],
      refetchType: "all",
    }),
    queryClient.invalidateQueries({
      queryKey: getUnreadInboxQueryKey(mailboxId),
    }),
    ...(mailboxId === DEMO_MAILBOX_ID
      ? [queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() })]
      : []),
  ]);
};

const getSortedMessages = (mailboxId: string) =>
  readSandboxState(mailboxId).messages.toSorted(
    (left, right) =>
      Number(new Date(right.internalDate ?? right.date ?? 0)) -
      Number(new Date(left.internalDate ?? left.date ?? 0))
  );

export const getDemoUnreadInboxThreadIds = (mailboxId: string) => [
  ...new Set(
    readSandboxState(mailboxId)
      .messages.filter(
        (message) =>
          isMessageUnread(message) && isMessageInMailbox(message, "inbox")
      )
      .map((message) => message.threadId)
  ),
];

export const getDemoMailboxes = () => ({
  defaultMailboxId: DEMO_MAILBOX_ID,
  groups: [
    {
      id: "demo-team",
      kind: "organization" as const,
      mailboxes: [
        {
          autoLabelEnabled: false,
          capabilities: getMailboxCapabilities({ provider: "gmail" }),
          connectionStatus: "connected" as const,
          displayName: "Demo Mailbox",
          emailAddress: DEMO_EMAIL_ADDRESS,
          grantRole: null,
          groupId: "demo-team",
          groupKind: "organization" as const,
          groupName: "Demo",
          id: DEMO_MAILBOX_ID,
          organizationId: "demo-team",
          ownerUserId: "demo-user",
          provider: "gmail" as const,
        },
      ],
      name: "Demo",
      slug: "demo-team",
    },
  ],
});

export const getDemoLabels = (): (MailLabelListItem & {
  color?: MailboxLabelColor | null;
  description: string | null;
  inclusionCriteria: string | null;
})[] => [
  {
    color: "cyan",
    description: "Client conversations and account activity.",
    id: "Label_Clients",
    inclusionCriteria:
      "Messages from clients about active work, requests, and account updates.",
    name: "Clients",
    type: "user",
  },
  {
    color: "green",
    description: "Invoices, payouts, and billing statements.",
    id: "Label_Finance",
    inclusionCriteria:
      "Payout reconciliations, invoices, and accounting summaries.",
    name: "Finance",
    type: "user",
  },
  {
    color: "purple",
    description: "Product planning, feedback, and release work.",
    id: "Label_Product",
    inclusionCriteria:
      "Product feedback, feature discussions, bug reports, and release updates.",
    name: "Product",
    type: "user",
  },
];

export const listDemoMessages = ({
  mailboxId = DEMO_MAILBOX_ID,
  category,
  maxResults = 50,
  pageToken,
  query,
}: {
  mailboxId?: string;
  category: MailListCategory;
  maxResults?: number;
  pageToken?: string;
  query?: string;
}): ListMessagesPageResult =>
  listDemoMail(getSortedMessages(mailboxId), {
    category,
    historyId: "demo-history",
    labels: getDemoLabels(),
    maxResults,
    pageToken,
    query,
  });

export const getDemoThread = (
  mailboxId: string,
  threadId: string
): ThreadMessagesResult =>
  getDemoMailThread(getSortedMessages(mailboxId), threadId);
export const getDemoMessageInspector = (
  mailboxId: string,
  messageId: string
): MessageInspectorResult => {
  const message = readSandboxState(mailboxId).messages.find(
    (entry) => entry.id === messageId
  );

  return {
    date: message?.date,
    from: message?.from,
    headers: [
      { name: "From", value: message?.from ?? "" },
      { name: "To", value: message?.to ?? "" },
      { name: "Subject", value: message?.subject ?? "" },
    ],
    id: messageId,
    messageHeaderId: message?.messageHeaderId,
    rawText: "Demo mode message source is local fixture data.",
    snippet: message?.snippet,
    subject: message?.subject,
    to: message?.to,
  };
};

const createDemoStore = (mailboxId: string): DemoSnoozeStore => ({
  mailboxId,
  updateMessages: (update) => {
    updateSandboxState(mailboxId, (state) => ({
      ...state,
      ...reconcileDemoSnoozes({
        messages: update(state.messages),
        snoozes: state.snoozes ?? {},
      }),
    }));
  },
  updateSnoozes: (update) => {
    updateSandboxState(mailboxId, (state) => ({
      ...state,
      ...update({ messages: state.messages, snoozes: state.snoozes ?? {} }),
    }));
  },
});

export const createDemoMailboxActions = (
  queryClient: QueryClient,
  mailboxId = DEMO_MAILBOX_ID
) =>
  createDemoActions(
    createDemoStore(mailboxId),
    async () => {
      await invalidateSandboxMail(queryClient, mailboxId);
    },
    "personal"
  );

const composeActions = createDemoComposeActions({
  ...createDemoStore(DEMO_MAILBOX_ID),
  prefix: "demo",
  sender: DEMO_EMAIL_ADDRESS,
});
export const {
  saveDraft: saveDemoDraft,
  sendDraft: sendDemoDraft,
  deleteDraft: deleteDemoDraft,
} = composeActions;
