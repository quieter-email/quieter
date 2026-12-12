"use client";

import { buildComposeDraftFromSavedDraftMessage } from "@quieter/app/features/compose/domain/compose-actions";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import {
  MailboxMessagesPanel,
  messagePanelsClassName,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/mailbox-messages-panel";
import {
  getLabelSearchPatch,
  useMailboxMessageId,
  useMailboxSearchActions,
  useMailboxThreadId,
  useOpenMailboxMessage,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { UnifiedInboxPanel } from "@quieter/app/features/mailbox/components/unified-inbox-panel";
import type { useMailLayout } from "@quieter/app/features/settings/domain/mail-layout-setting";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { cn } from "@quieter/ui/cn";
import { useRef, useState } from "react";
import type { ComponentProps } from "react";

export const CombinedMailPanels = ({
  reader,
  searchHandle,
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
  userId,
}: {
  searchHandle?: ComponentProps<typeof MailboxMessagesPanel>["searchHandle"];
  reader?: ComponentProps<typeof MailboxMessagesPanel>["reader"];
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
  userId: string;
}) => {
  const onePanelDesktop =
    mailLayout === "one-panel" ||
    reader?.focused === true ||
    reader?.proofOpen === true;
  const messageId = useMailboxMessageId() ?? null;
  const threadId = useMailboxThreadId() ?? null;
  const setMailboxSearch = useMailboxSearchActions();
  const openMailboxMessage = useOpenMailboxMessage();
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
        searchHandle={searchHandle}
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
        onSelectMessage={async (
          sourceMailboxId,
          nextMessageId,
          nextThreadId
        ) => {
          const focus = pendingKeyboardOpenRef.current;
          pendingKeyboardOpenRef.current = false;
          const opened = await openMailboxMessage(
            {
              mailboxId: sourceMailboxId,
              messageId: nextMessageId,
              threadId: nextThreadId,
            },
            !!messageId ||
              (!onePanelDesktop &&
                !window.matchMedia("(max-width: 1023.98px)").matches)
          );
          if (opened) {
            setCombinedFocusTarget(
              focus
                ? { mailboxId: sourceMailboxId, messageId: nextMessageId }
                : null
            );
          }
          return opened;
        }}
        renderDetail={(navigation) =>
          messageId ? (
            <MailboxMessagesPanel
              mailLayout={mailLayout}
              reader={reader && { ...reader, ...navigation }}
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
            />
          ) : null
        }
        searchQuery={searchQuery}
        userId={userId}
      />
    </div>
  );
};
