"use client";

import { ChatView } from "@quieter/app/features/chat/components/chat-view";
import { buildComposeDraftFromSavedDraftMessage } from "@quieter/app/features/compose/domain/compose-actions";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { MailboxMessagesPanel } from "@quieter/app/features/mailbox/components/mailbox-workspace/mailbox-messages-panel";
import {
  getLabelSearchPatch,
  useMailboxMessageId,
  useMailboxSearchActions,
  useMailboxThreadId,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { UnifiedInboxPanel } from "@quieter/app/features/mailbox/components/unified-inbox-panel";
import type { useMailLayout } from "@quieter/app/features/settings/domain/mail-layout-setting";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { cn } from "@quieter/ui/cn";
import { workspaceGutterClassName } from "@quieter/ui/workspace-section";
import { useMemo, useRef, useState } from "react";
import type { ComponentProps } from "react";

export const messagePanelsClassName = cn(
  workspaceGutterClassName,
  "absolute inset-0 flex min-h-0 min-w-0 flex-col overflow-hidden lg:grid lg:grid-cols-[minmax(20rem,max(34%,405px))_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:pl-(--workspace-gutter)"
);

export const CombinedMailPanels = ({
  activeMailbox,
  composeMailbox,
  currentUserEmail,
  isDemoMode,
  isManagedDemoMode,
  mailLayout,
  mailboxes,
  onComposeDraftRequested,
  onManageSnippets,
  onOpenSidebar,
  onReconnectMailbox,
  onSearch,
  persistComposeDrafts,
  searchQuery,
  selectedMailboxId,
  selectedMailboxProvider,
  signature,
  userId,
}: {
  activeMailbox: MailboxCategory;
  composeMailbox: ComponentProps<typeof MailboxMessagesPanel>["senderMailbox"];
  currentUserEmail: string | null;
  isDemoMode: boolean;
  isManagedDemoMode: boolean;
  mailLayout: ReturnType<typeof useMailLayout>;
  mailboxes: ComponentProps<typeof UnifiedInboxPanel>["mailboxes"];
  onComposeDraftRequested: (
    draft: ComposeDraftState,
    mailboxId?: string
  ) => void;
  onManageSnippets: () => void;
  onOpenSidebar: () => void;
  onReconnectMailbox: ComponentProps<
    typeof UnifiedInboxPanel
  >["onReconnectMailbox"];
  onSearch: (query: string) => void;
  persistComposeDrafts: boolean;
  searchQuery: string;
  selectedMailboxId: string;
  selectedMailboxProvider?: "api" | "gmail" | "managed" | null;
  signature: ComponentProps<typeof MailboxMessagesPanel>["signature"];
  userId: string;
}) => {
  const onePanelDesktop = mailLayout === "one-panel";
  const messageId = useMailboxMessageId() ?? null;
  const threadId = useMailboxThreadId() ?? null;
  const setMailboxSearch = useMailboxSearchActions();
  const [combinedFocusTarget, setCombinedFocusTarget] = useState<{
    mailboxId: string;
    messageId: string;
  } | null>(null);
  const pendingKeyboardOpenRef = useRef(false);
  return (
    <div
      className={cn(messagePanelsClassName, {
        "lg:grid-cols-1": onePanelDesktop,
      })}
    >
      <UnifiedInboxPanel
        wideCompactRows={onePanelDesktop}
        activeMailbox={activeMailbox}
        activeMailboxId={selectedMailboxId}
        activeMessageId={messageId}
        activeThreadId={threadId}
        mailboxes={mailboxes}
        onOpenSidebar={onOpenSidebar}
        onReconnectMailbox={onReconnectMailbox}
        onSearch={onSearch}
        onDeactivateActiveMessage={() => {
          pendingKeyboardOpenRef.current = false;
          setCombinedFocusTarget(null);
          void setMailboxSearch({ messageId: null, threadId: null });
        }}
        onFilterByLabel={(label, sourceMailboxId) => {
          pendingKeyboardOpenRef.current = false;
          setCombinedFocusTarget(null);
          void setMailboxSearch(
            getLabelSearchPatch(sourceMailboxId, label.name, activeMailbox)
          );
        }}
        onKeyboardOpenMessage={() => {
          pendingKeyboardOpenRef.current = true;
          queueMicrotask(() => {
            pendingKeyboardOpenRef.current = false;
          });
        }}
        onOpenDraft={(sourceMailboxId, message) => {
          onComposeDraftRequested(
            buildComposeDraftFromSavedDraftMessage(message),
            sourceMailboxId
          );
        }}
        onSelectMessage={(sourceMailboxId, nextMessageId, nextThreadId) => {
          setCombinedFocusTarget(
            pendingKeyboardOpenRef.current
              ? { mailboxId: sourceMailboxId, messageId: nextMessageId }
              : null
          );
          pendingKeyboardOpenRef.current = false;
          void setMailboxSearch(
            {
              chatId: sourceMailboxId === selectedMailboxId ? undefined : null,
              mailboxId: sourceMailboxId,
              messageId: nextMessageId,
              threadId: nextThreadId,
            },
            {
              replace:
                !!messageId ||
                (!onePanelDesktop &&
                  !window.matchMedia("(max-width: 1023.98px)").matches),
            }
          );
        }}
        searchQuery={searchQuery}
        userId={userId}
      />
      {messageId ? (
        <MailboxMessagesPanel
          mailLayout={mailLayout}
          detailOnly
          activeMailbox={activeMailbox}
          senderMailbox={composeMailbox}
          currentUserEmail={currentUserEmail}
          focusOnOpen={
            combinedFocusTarget?.mailboxId === selectedMailboxId &&
            combinedFocusTarget.messageId === messageId
          }
          isDemoMode={isDemoMode}
          isManagedDemoMode={isManagedDemoMode}
          key={selectedMailboxId}
          mailboxId={selectedMailboxId}
          mailboxProvider={selectedMailboxProvider ?? "gmail"}
          onComposeDraftRequested={onComposeDraftRequested}
          onFocusRequestComplete={() => {
            setCombinedFocusTarget(null);
          }}
          onManageSnippets={onManageSnippets}
          onOpenSidebar={onOpenSidebar}
          onSearchQueryChange={onSearch}
          persistComposeDrafts={persistComposeDrafts}
          searchQuery={searchQuery}
          signature={signature}
        />
      ) : null}
    </div>
  );
};

export const MailboxChat = ({
  query,
  ...props
}: Omit<ComponentProps<typeof ChatView>, "mailContext"> & {
  query: string;
}) => {
  const messageId = useMailboxMessageId();
  const threadId = useMailboxThreadId();
  const mailContext = useMemo(
    () =>
      messageId || threadId || query
        ? { messageId, query: query || undefined, threadId }
        : undefined,
    [messageId, query, threadId]
  );
  return <ChatView {...props} mailContext={mailContext} />;
};
