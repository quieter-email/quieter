// @vitest-environment jsdom
import { createMailboxActionHandlers } from "@quieter/app/features/mailbox/components/mailbox-action-handlers";
import { MessageView } from "@quieter/app/features/message-thread/components/message-view";
import {
  reminderListOptions,
  reminderPreferencesOptions,
} from "@quieter/app/features/reminders/reminder-query";
import type { MessageListItem } from "@quieter/app/lib/mail";
import { labelOrganizationQueryOptions } from "@quieter/app/lib/mail/label-organization-query";
import { labelSuggestionsQueryOptions } from "@quieter/app/lib/mail/label-suggestions-query";
import { getLabelsQueryKey } from "@quieter/app/lib/mail/labels-query";
import { getThreadQueryKey } from "@quieter/app/lib/mail/thread-query";
import { verificationCodesQueryOptions } from "@quieter/app/lib/mail/verification-codes-query";
import { emptyLabelOrganization } from "@quieter/mail/mailbox-organization";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

vi.mock(import("../../mailbox/components/mail-snooze-popover"), () => ({
  MailSnoozePopover: () => <span />,
  MailSnoozeStatus: () => <span />,
}));
vi.mock(
  import("@quieter/app/features/message-thread/components/conversation-placement-action"),
  () => ({ ConversationPlacementAction: () => <span /> })
);
vi.mock(
  import("@quieter/app/features/message-thread/components/correspondent-history-action"),
  () => ({ CorrespondentHistoryAction: () => null })
);
vi.mock(
  import("@quieter/app/features/message-thread/components/message-actions"),
  () => ({ MessageActionsDropdown: () => null })
);
vi.mock(
  import("@quieter/app/features/message-thread/components/message-cards"),
  () => ({
    SingleMessageCard: ({ message }: { message: MessageListItem }) => (
      <div data-testid="single-message-card">{message.subject}</div>
    ),
    ThreadMessageList: () => <span />,
  })
);
vi.mock(
  import("@quieter/app/features/message-thread/components/thread-action-results"),
  () => ({ ThreadActionResults: () => null })
);
vi.mock(import("./use-message-view-hotkeys"), () => ({
  useMessageViewHotkeys: () => {},
}));
vi.mock(import("@quieter/app/lib/auth"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    authClient: {
      ...actual.authClient,
      useSession: () => ({
        data: null,
        error: null,
        isPending: false,
        isRefetching: false,
        refetch:
          vi.fn<ReturnType<typeof actual.authClient.useSession>["refetch"]>(),
      }),
    },
  };
});
vi.mock(import("@quieter/app/lib/orpc"), async (importOriginal) => {
  const actual = await importOriginal();
  const rpc: typeof actual.rpc = {
    ...actual.rpc,
    mail: {
      ...actual.rpc.mail,
      getLabelOrganization: vi
        .fn<typeof actual.rpc.mail.getLabelOrganization>()
        .mockResolvedValue({ groups: [], labelGroups: {} }),
      getThread: vi
        .fn<typeof actual.rpc.mail.getThread>()
        .mockResolvedValue({ messages: [], threadId: "" }),
      listLabelSuggestions: vi
        .fn<typeof actual.rpc.mail.listLabelSuggestions>()
        .mockResolvedValue([]),
      listLabels: vi
        .fn<typeof actual.rpc.mail.listLabels>()
        .mockResolvedValue([]),
      listVerificationCodes: vi
        .fn<typeof actual.rpc.mail.listVerificationCodes>()
        .mockResolvedValue({ items: [] }),
    },
    reminders: {
      ...actual.rpc.reminders,
      list: vi
        .fn<typeof actual.rpc.reminders.list>()
        .mockResolvedValue({ items: [], nextCursor: null }),
      preferences: vi
        .fn<typeof actual.rpc.reminders.preferences>()
        .mockResolvedValue({
          automatic: false,
          suggestions: false,
          timeZone: "Etc/UTC",
        }),
      suggestion: vi
        .fn<typeof actual.rpc.reminders.suggestion>()
        .mockResolvedValue({ status: "none", suggestion: null }),
    },
  };
  return { ...actual, rpc };
});

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const MAILBOX_ID = "gmail-mailbox-1";

const USER_LABELS: MailboxLabel[] = [
  {
    autoLabel: null,
    color: "green",
    description: null,
    id: "Label_Finance",
    inclusionCriteria: null,
    name: "Finance",
    position: 0,
    provider: "gmail",
    type: "user",
    visible: true,
  },
  {
    autoLabel: null,
    color: "blue",
    description: null,
    id: "Label_Product",
    inclusionCriteria: null,
    name: "Product",
    position: 1,
    provider: "gmail",
    type: "user",
    visible: true,
  },
  {
    autoLabel: null,
    color: "purple",
    description: null,
    id: "Label_Clients",
    inclusionCriteria: null,
    name: "Clients",
    position: 2,
    provider: "gmail",
    type: "user",
    visible: true,
  },
];

const createSingleMessageThread = ({
  id,
  labelId,
  subject,
}: {
  id: string;
  labelId: string;
  subject: string;
}): MessageListItem => ({
  bodyText: `Body for ${subject}`,
  from: "Sender <sender@example.invalid>",
  id,
  labelIds: ["INBOX", labelId],
  snippet: `Snippet for ${subject}`,
  subject,
  threadId: id,
  threadLabelIds: ["INBOX", labelId],
  threadMessageCount: 1,
  to: "me@example.invalid",
});

const cleanups: (() => void)[] = [];

const mountMessageView = (messages: readonly MessageListItem[]) => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Number.POSITIVE_INFINITY,
      },
    },
  });
  queryClient.setQueryData(getLabelsQueryKey(MAILBOX_ID), USER_LABELS);
  queryClient.setQueryData(
    labelOrganizationQueryOptions(MAILBOX_ID).queryKey,
    emptyLabelOrganization
  );
  queryClient.setQueryData(
    reminderListOptions(MAILBOX_ID, "active", false).queryKey,
    { items: [], nextCursor: null }
  );
  queryClient.setQueryData(reminderPreferencesOptions(MAILBOX_ID).queryKey, {
    automatic: false,
    suggestions: false,
    timeZone: "Etc/UTC",
  });

  for (const message of messages) {
    queryClient.setQueryData(getThreadQueryKey(MAILBOX_ID, message.threadId), {
      messages: [message],
      snippet: message.snippet,
      subject: message.subject,
      threadId: message.threadId,
    });
    queryClient.setQueryData(
      labelSuggestionsQueryOptions(MAILBOX_ID, [message.id]).queryKey,
      []
    );
    queryClient.setQueryData(
      verificationCodesQueryOptions(
        queryClient,
        MAILBOX_ID,
        { messageIds: [message.id], mode: "messages" },
        true
      ).queryKey,
      { items: [] }
    );
  }

  const mailboxActions = createMailboxActionHandlers({
    activeMailbox: "inbox",
    activeSearchQuery: "",
    isMessageActionPending: () => false,
    isThreadActionPending: () => false,
    mailboxId: MAILBOX_ID,
    queryClient,
    refreshSearchResultsIfNeeded: vi
      .fn<() => Promise<void>>()
      .mockResolvedValue(),
    setMessageActionPending: () => {},
    setMessageActionsPending: () => {},
    setThreadActionPending: () => {},
    setThreadActionsPending: () => {},
    unsubscribeFromMessageMutation: vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValue(false),
  });
  const pendingActions = {
    isMessageActionPending: () => false,
    isThreadActionPending: () => false,
  };

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanups.push(() => {
    act(() => {
      root.unmount();
    });
    queryClient.clear();
    container.remove();
  });

  const renderMessage = (message: MessageListItem) => {
    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MessageView
            activeMailbox="inbox"
            currentUserEmail="me@example.invalid"
            mailboxActions={mailboxActions}
            mailboxId={MAILBOX_ID}
            mailboxProvider="gmail"
            message={message}
            pendingActions={pendingActions}
          />
        </QueryClientProvider>
      );
    });
  };

  return { container, renderMessage };
};

describe("MessageView header reconciliation across thread switches", () => {
  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.restoreAllMocks();
  });

  test("replaces conversation labels cleanly when switching between single-message threads", () => {
    const consoleError = vi.spyOn(console, "error");
    const threadA = createSingleMessageThread({
      id: "thread-a",
      labelId: "Label_Finance",
      subject: "Quarterly invoice",
    });
    const threadB = createSingleMessageThread({
      id: "thread-b",
      labelId: "Label_Product",
      subject: "Roadmap review",
    });
    const threadC = createSingleMessageThread({
      id: "thread-c",
      labelId: "Label_Clients",
      subject: "Client kickoff",
    });

    const { container, renderMessage } = mountMessageView([
      threadA,
      threadB,
      threadC,
    ]);

    renderMessage(threadA);
    let labelGroups = container.querySelectorAll(
      '[aria-label="Conversation labels"]'
    );
    expect(labelGroups).toHaveLength(1);
    expect(labelGroups[0]?.textContent).toContain("Finance");

    renderMessage(threadB);
    labelGroups = container.querySelectorAll(
      '[aria-label="Conversation labels"]'
    );
    expect(labelGroups).toHaveLength(1);
    expect(labelGroups[0]?.textContent).toContain("Product");
    expect(labelGroups[0]?.textContent).not.toContain("Finance");

    renderMessage(threadC);
    labelGroups = container.querySelectorAll(
      '[aria-label="Conversation labels"]'
    );
    expect(labelGroups).toHaveLength(1);
    expect(labelGroups[0]?.textContent).toContain("Clients");
    expect(labelGroups[0]?.textContent).not.toContain("Finance");
    expect(labelGroups[0]?.textContent).not.toContain("Product");

    expect(consoleError).not.toHaveBeenCalled();
  });
});
