"use client";

import {
  Loading03Icon,
  Mail01Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";
import { MobileHeader } from "@quieter/app/components/mobile-header";
import { AgentWorkspaceProvider } from "@quieter/app/features/chat/components/agent-workspace";
import { AssistantSidebar } from "@quieter/app/features/chat/components/assistant-sidebar";
import {
  AssistantSidebarContext,
  AssistantSidebarTrigger,
} from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { ChatView } from "@quieter/app/features/chat/components/chat-view";
import { useAgentWorkspace } from "@quieter/app/features/chat/domain/workspace-context";
import { ComposeWorkspaceHeader } from "@quieter/app/features/compose/components/compose-workspace-header";
import type { RestoreUndoneDraft } from "@quieter/app/features/compose/components/held-send-toast";
import { buildComposeDraftFromSavedDraftMessage } from "@quieter/app/features/compose/domain/compose-actions";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { syncUnlinkedBrowserDrafts } from "@quieter/app/features/compose/domain/draft-recovery";
import { useKeyboardShortcuts } from "@quieter/app/features/hotkeys/components/keyboard-shortcuts-context";
import { MailSubviewHeader } from "@quieter/app/features/mailbox/components/mail-subview-header";
import { FirstRunManagedMailSetup } from "@quieter/app/features/mailbox/components/mailbox-workspace/first-run-managed-mail-setup";
import { MailboxMessagesPanel } from "@quieter/app/features/mailbox/components/mailbox-workspace/mailbox-messages-panel";
import {
  getLabelSearchPatch,
  useMailboxMessageId,
  useMailboxSearchActions,
  useMailboxThreadId,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import {
  loadCalendarWorkspace,
  loadComposeWorkspace,
  loadSnippetWorkspace,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders";
import { UnifiedInboxPanel } from "@quieter/app/features/mailbox/components/unified-inbox-panel";
import type { MailboxWorkspaceView } from "@quieter/app/features/mailbox/domain/mailbox-workspace-view";
import { LabelsWorkspacePanel } from "@quieter/app/features/message-labels/components/labels-workspace-panel";
import { MailSidebar } from "@quieter/app/features/navigation/components/mail-sidebar";
import { MailboxOrganizer } from "@quieter/app/features/navigation/components/mailbox-organizer";
import type { MailboxSwitcherOrder } from "@quieter/app/features/navigation/components/mailbox-switcher";
import type { ReminderOpenRequest } from "@quieter/app/features/reminders/reminders-panel";
import { userBillingQueryOptions } from "@quieter/app/features/settings/domain/billing";
import { useMailLayout } from "@quieter/app/features/settings/domain/mail-layout-setting";
import { authClient } from "@quieter/app/lib/auth";
import { warmSettingsDestination } from "@quieter/app/lib/background-prefetch";
import { chatQueryOptions } from "@quieter/app/lib/chat-query";
import { draftRecoveryJournal } from "@quieter/app/lib/draft-recovery-journal";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { refreshCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/index";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { inboxRouteApi } from "@quieter/app/lib/route-apis";
import { appRuntime } from "@quieter/app/runtime";
import { Button, LinkButton } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { WorkspaceDock } from "@quieter/ui/workspace-dock";
import {
  WorkspaceHeader,
  WorkspaceSection,
  workspaceGutterClassName,
} from "@quieter/ui/workspace-section";
import { captureException } from "@sentry/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { domAnimation, LazyMotion, m } from "motion/react";
import {
  Activity,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentProps, ReactNode } from "react";

import { useCommandPalette } from "../../../hotkeys/components/command-palette-context";

const CalendarWorkspace = lazy(loadCalendarWorkspace);

const messagePanelsClassName = cn(
  workspaceGutterClassName,
  "absolute inset-0 flex min-h-0 min-w-0 flex-col overflow-hidden lg:grid lg:grid-cols-[minmax(20rem,max(34%,405px))_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:pl-(--workspace-gutter)"
);

type MailboxSidebarGroups = ComponentProps<typeof MailSidebar>["groups"];
type MailboxSidebarChats = { id: string; title: string | null }[];

type MailboxWorkspaceLayoutState = {
  isMobileSidebarOpen: boolean;
};

type MailboxWorkspaceContentProps = {
  accountLabel?: string;
  userId: string;
  sessionId?: string;
  activeMailbox: MailboxCategory | null;
  chatId: string | null;
  chats: MailboxSidebarChats;
  composeSession: {
    key: number;
    draft: ComposeDraftState | null;
    mailboxId: string | null;
  };
  currentUserEmail: string | null;
  draftChatKey: string;
  isComposeMailbox: boolean;
  isSnippetMailbox: boolean;
  isConnectingGmail: boolean;
  isDemoMode: boolean;
  isMailboxesError?: boolean;
  isMailboxesPending?: boolean;
  isManagedDemoMode: boolean;
  layoutState: MailboxWorkspaceLayoutState;
  mailboxGroups: MailboxSidebarGroups;
  onCloseSubview: () => void;
  onComposeSenderSwitch: (mailboxId: string) => Promise<void>;
  onConnectGmail: () => void;
  onRetryMailboxes?: () => void;
  onComposeDraftRequested: (
    draft: ComposeDraftState,
    mailboxId?: string
  ) => void;
  onComposeNewMail: () => void;
  onManageSnippets: () => void;
  onMobileOpenChange: (open: boolean) => void;
  onRestoreUndoneSend: RestoreUndoneDraft;
  onOpenSidebar: () => void;
  onReorderMailboxSwitcher: (order: MailboxSwitcherOrder) => void;
  onSearch: (query: string) => void;
  onCreateChat: () => void;
  onDeleteChat: (chatId: string) => void;
  onRenameChat: (chatId: string, title: string) => void;
  onReconnectMailbox: (mailbox: { emailAddress: string; id: string }) => void;
  onSelectChat: (chatId: string) => void;
  onSelectMailbox: (mailbox: MailboxCategory) => void;
  onSelectMailboxId: (mailboxId: string) => void;
  onSelectView: (view: MailboxWorkspaceView) => void;
  onChatIdChange: (chatId: string) => void;
  persistComposeDrafts: boolean;
  reconnectError: string | null;
  reconnectingMailboxId: string | null;
  searchQuery: string;
  selectedMailboxId: string | null;
  selectedMailboxProvider: "api" | "gmail" | "managed" | null;
  selectedMailboxNeedsReconnect: boolean;
  selectedView: MailboxWorkspaceView;
  signature?: { html: string | null; text: string | null };
};

const workspaceContentMotion = {
  animate: { filter: "blur(0px)", opacity: 1, scale: 1 },
  exit: { filter: "blur(14px)", opacity: 0, scale: 0.96 },
  initial: { filter: "blur(14px)", opacity: 0, scale: 0.96 },
  // oxlint-disable-next-line shadcn/no-inline-styles -- Motion preset pivots around the center.
  style: { transformOrigin: "center center" },
  transition: { duration: 0.18, ease: "easeOut" },
} as const;

const ComposeWorkspaceLoading = ({
  onClose,
  onOpenSidebar,
}: Pick<MailboxWorkspaceContentProps, "onOpenSidebar"> & {
  onClose: () => void;
}) => (
  <div className="flex h-full min-h-0 flex-col" data-compose-workspace>
    <ComposeWorkspaceHeader
      closeAction={{ label: "Close composer", onClick: onClose }}
      onOpenSidebar={onOpenSidebar}
    />
    <output
      aria-label="Loading composer"
      aria-live="polite"
      className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col items-center justify-center gap-3 p-6 text-body text-muted-fg sm:p-8"
    >
      <Icon aria-hidden size={20} animation="spin" icon={Loading03Icon} />
      Loading composer…
    </output>
  </div>
);

const SnippetWorkspaceLoading = ({
  onOpenSidebar,
}: {
  onOpenSidebar: () => void;
}) => (
  <WorkspaceSection className="lg:col-span-2">
    <WorkspaceHeader>
      <MailSubviewHeader onOpenSidebar={onOpenSidebar} title="Snippets" />
    </WorkspaceHeader>
    <output
      aria-label="Loading snippets"
      aria-live="polite"
      className="flex flex-1 items-center justify-center gap-3 text-body text-muted-fg"
    >
      <Icon aria-hidden size={20} animation="spin" icon={Loading03Icon} />
      Loading snippets…
    </output>
  </WorkspaceSection>
);

type WorkspaceModuleResource<Module> = {
  load: () => Promise<Module>;
  readonly module: Module | undefined;
};

const createWorkspaceModuleResource = <Module,>(
  load: () => Promise<Module>
): WorkspaceModuleResource<Module> => {
  let module: Module | undefined;
  return {
    async load() {
      module = await load();
      return module;
    },
    get module() {
      return module;
    },
  };
};

const composeWorkspaceResource =
  createWorkspaceModuleResource(loadComposeWorkspace);

const snippetWorkspaceResource =
  createWorkspaceModuleResource(loadSnippetWorkspace);

// Keep module loading in state so Suspense cannot postpone a ready workspace.
const useWorkspaceModule = <Module,>(
  resource: WorkspaceModuleResource<Module>
) => {
  const [loadState, setLoadState] = useState<
    { module: Module } | { error: unknown } | null
  >(() => (resource.module === undefined ? null : { module: resource.module }));

  useEffect((): (() => void) | undefined => {
    if (loadState !== null) {
      return undefined;
    }
    let active = true;
    const load = async () => {
      try {
        const module = await resource.load();
        if (active) {
          setLoadState({ module });
        }
      } catch (error) {
        if (active) {
          setLoadState({ error });
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [loadState, resource]);

  if (loadState === null) {
    return null;
  }
  if ("error" in loadState) {
    throw loadState.error;
  }
  return loadState.module;
};

const ComposeWorkspace = (
  props: ComponentProps<
    Awaited<ReturnType<typeof loadComposeWorkspace>>["default"]
  >
) => {
  const module = useWorkspaceModule(composeWorkspaceResource);
  if (module === null) {
    return (
      <ComposeWorkspaceLoading
        onClose={props.onClose}
        onOpenSidebar={props.onOpenSidebar}
      />
    );
  }
  const Workspace = module.default;
  return <Workspace {...props} />;
};

const SnippetWorkspace = (
  props: ComponentProps<
    Awaited<ReturnType<typeof loadSnippetWorkspace>>["default"]
  >
) => {
  const module = useWorkspaceModule(snippetWorkspaceResource);
  if (module === null) {
    return <SnippetWorkspaceLoading onOpenSidebar={props.onOpenSidebar} />;
  }
  const Workspace = module.default;
  return <Workspace {...props} />;
};

const NoMailboxWorkspace = ({
  connectError,
  isConnectingGmail,
  mailboxGroups,
  onConnectGmail,
}: {
  connectError: string | null;
  isConnectingGmail: boolean;
  mailboxGroups: MailboxSidebarGroups;
  onConnectGmail: () => void;
}) => {
  const [setupMode, setSetupMode] = useState<"choice" | "managed">("choice");
  const queryClient = useQueryClient();
  const router = useRouter();
  const preview = usePreviewPersona();
  const warmSettings = () => {
    void warmSettingsDestination({
      isSandboxMode: preview !== null,
      queryClient,
      router,
    });
  };

  return (
    <LazyMotion features={domAnimation}>
      <m.section
        initial={{ filter: "blur(14px)", opacity: 0, scale: 0.96 }}
        animate={{ filter: "blur(0px)", opacity: 1, scale: 1 }}
        exit={{ filter: "blur(14px)", opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        className={cn(
          "absolute inset-0 flex items-center justify-center overflow-y-auto lg:px-6 lg:py-8",
          { "px-6 py-8": setupMode !== "managed" }
        )}
      >
        <LinkButton
          aria-label="Settings"
          className={cn("group absolute bottom-5 left-5 justify-start", {
            "max-lg:hidden": setupMode === "managed",
          })}
          onFocus={warmSettings}
          onMouseEnter={warmSettings}
          onPointerDown={warmSettings}
          search={{ from: "/" }}
          to="/settings"
          variant="ghost"
        >
          <Icon icon={Settings01Icon} />
          Settings
        </LinkButton>
        {setupMode === "managed" ? (
          <m.div
            className="h-full w-full lg:h-auto"
            {...workspaceContentMotion}
          >
            <FirstRunManagedMailSetup
              onBack={() => {
                setSetupMode("choice");
              }}
              organizations={mailboxGroups.map((group) => ({
                id: group.id,
                mailboxes: group.mailboxes.flatMap((mailbox) =>
                  mailbox.provider === "api"
                    ? []
                    : [{ provider: mailbox.provider }]
                ),
                name: group.name,
              }))}
            />
          </m.div>
        ) : (
          <m.div
            className="w-full max-w-2xl text-center"
            {...workspaceContentMotion}
          >
            <Icon
              aria-hidden
              size={20}
              tone="muted"
              className="mx-auto"
              icon={Mail01Icon}
            />
            <Text as="h1" className="mt-5" size="lg" weight="medium">
              Connect a mailbox
            </Text>
            <p className="mx-auto mt-2 max-w-md text-body text-muted-fg">
              Connect Gmail, or set up managed mail to send and receive from
              your own domain with managed mailboxes and API keys.
            </p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <Button
                disabled={isConnectingGmail}
                onClick={onConnectGmail}
                type="button"
                variant="card"
              >
                <span className="flex items-center gap-2 text-body font-medium text-fg">
                  <Icon
                    aria-hidden
                    animation={isConnectingGmail ? "spin" : undefined}
                    icon={isConnectingGmail ? Loading03Icon : Mail01Icon}
                  />
                  {isConnectingGmail ? "Opening Google" : "Connect Gmail"}
                </span>
                <span className="mt-2 block text-body text-muted-fg">
                  Add an existing Gmail or Google Workspace inbox.
                </span>
              </Button>
              <Button
                onClick={() => {
                  setSetupMode("managed");
                }}
                type="button"
                variant="card"
              >
                <span className="flex items-center gap-2 text-body font-medium text-fg">
                  <Icon aria-hidden icon={Mail01Icon} />
                  Set up managed mail
                </span>
                <span className="mt-2 block text-body text-muted-fg">
                  Use your own domain with managed mailboxes and API keys.
                </span>
              </Button>
            </div>
            <div className="mt-4">
              <LinkButton
                onFocus={warmSettings}
                onMouseEnter={warmSettings}
                onPointerDown={warmSettings}
                search={{ from: "/" }}
                to="/settings"
                variant="ghost"
              >
                Open settings
              </LinkButton>
            </div>
            {connectError ? (
              <Text className="mt-3" tone="destructive">
                {connectError}
              </Text>
            ) : null}
          </m.div>
        )}
      </m.section>
    </LazyMotion>
  );
};

const CombinedMailPanels = ({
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
}: Pick<
  MailboxWorkspaceContentProps,
  | "currentUserEmail"
  | "isDemoMode"
  | "isManagedDemoMode"
  | "onComposeDraftRequested"
  | "onManageSnippets"
  | "onOpenSidebar"
  | "onReconnectMailbox"
  | "onSearch"
  | "persistComposeDrafts"
  | "searchQuery"
  | "selectedMailboxProvider"
  | "signature"
  | "userId"
> & {
  activeMailbox: MailboxCategory;
  composeMailbox: ComponentProps<typeof MailboxMessagesPanel>["senderMailbox"];
  mailLayout: ReturnType<typeof useMailLayout>;
  mailboxes: ComponentProps<typeof UnifiedInboxPanel>["mailboxes"];
  selectedMailboxId: string;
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

const MailboxChat = ({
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

const MailboxWorkspaceContentInner = ({
  accountLabel,
  userId,
  sessionId: initialSessionId,
  activeMailbox,
  chatId,
  chats,
  composeSession,
  currentUserEmail,
  draftChatKey,
  isComposeMailbox,
  isSnippetMailbox,
  isConnectingGmail,
  isDemoMode,
  isMailboxesError = false,
  isMailboxesPending = false,
  isManagedDemoMode,
  layoutState,
  mailboxGroups,
  onCloseSubview,
  onComposeSenderSwitch,
  onConnectGmail,
  onRetryMailboxes,
  onComposeDraftRequested,
  onComposeNewMail,
  onManageSnippets,
  onRestoreUndoneSend,
  onMobileOpenChange,
  onOpenSidebar,
  onReorderMailboxSwitcher,
  onSearch,
  onCreateChat,
  onDeleteChat,
  onRenameChat,
  onReconnectMailbox,
  onSelectChat,
  onSelectMailbox,
  onSelectMailboxId,
  onSelectView,
  onChatIdChange,
  persistComposeDrafts,
  reconnectError,
  reconnectingMailboxId,
  searchQuery,
  selectedMailboxId,
  selectedMailboxProvider,
  selectedMailboxNeedsReconnect,
  selectedView,
  signature,
}: MailboxWorkspaceContentProps) => {
  const mailLayout = useMailLayout();
  const onePanelDesktop = mailLayout === "one-panel";
  const setMailboxSearch = useMailboxSearchActions();
  const workspace = inboxRouteApi.useSearch({
    select: (search) => search.workspace,
  });
  const calendarActive = workspace === "calendar";
  const isDraftsMailbox = inboxRouteApi.useSearch({
    select: (search) => search.mailbox === "drafts",
  });
  const allInboxesActive = selectedView === "all-inboxes";
  const mailViewActive =
    !isComposeMailbox &&
    !isSnippetMailbox &&
    (selectedView === "inbox" || allInboxesActive);
  const mailboxes = mailboxGroups.flatMap((group) => group.mailboxes);
  const senderMailboxes = mailboxes
    .filter(
      (mailbox) =>
        mailbox.provider !== "api" &&
        mailbox.connectionStatus === "connected" &&
        mailbox.grantRole !== "reader"
    )
    .map((mailbox) => ({
      ...mailbox,
      signatureHtml: mailbox.signatureHtml ?? null,
      signatureText: mailbox.signatureText ?? null,
    }));
  const composeMailbox = mailboxes.find(
    (mailbox) => mailbox.id === selectedMailboxId
  );
  const reminderRouteId = inboxRouteApi.useSearch({
    select: (search) => search.reminderId,
  });
  const [assistantTab, setAssistantTab] = useState<"chat" | "reminders">(
    "chat"
  );
  const [reminderRequest, setReminderRequest] =
    useState<ReminderOpenRequest | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantOpened, setAssistantOpened] = useState(false);
  const [assistantFocusRequest, setAssistantFocusRequest] = useState(0);
  const queryClient = useQueryClient();
  const sessionId =
    authClient.useSession().data?.session.id ?? initialSessionId;
  const [interruptedCompose, setInterruptedCompose] = useState<{
    drafts: ComposeDraftState[];
    mailboxId: string;
    sessionId: string;
  }>();
  const canSyncBrowserDrafts =
    isDraftsMailbox &&
    !isDemoMode &&
    !isManagedDemoMode &&
    senderMailboxes.some(({ id }) => id === selectedMailboxId);
  useEffect((): (() => void) | undefined => {
    if (!canSyncBrowserDrafts || !sessionId || !selectedMailboxId) {
      return undefined;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const { pending, synced } = await syncUnlinkedBrowserDrafts(
          { mailboxId: selectedMailboxId, userId },
          draftRecoveryJournal.session(userId, sessionId),
          controller.signal
        );
        if (controller.signal.aborted) {
          return;
        }
        setInterruptedCompose({
          drafts: pending,
          mailboxId: selectedMailboxId,
          sessionId,
        });
        if (synced) {
          await refreshCachedMailboxQueries(
            queryClient,
            selectedMailboxId,
            "drafts"
          );
        }
      } catch {
        if (!controller.signal.aborted) {
          captureException(new Error("Could not sync an older browser draft"), {
            tags: { boundary: "compose-draft-sync" },
          });
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [canSyncBrowserDrafts, queryClient, selectedMailboxId, sessionId, userId]);
  const interruptedDrafts =
    canSyncBrowserDrafts &&
    interruptedCompose &&
    interruptedCompose.mailboxId === selectedMailboxId &&
    interruptedCompose.sessionId === sessionId
      ? interruptedCompose.drafts
      : [];
  const assistantAvailable =
    Boolean(selectedMailboxId) && selectedMailboxProvider !== "api";
  useEffect(() => {
    if (assistantAvailable) {
      void Promise.allSettled([queryClient.query(userBillingQueryOptions())]);
    }
  }, [assistantAvailable, queryClient]);
  useEffect(() => {
    if (assistantAvailable && selectedMailboxId && chatId !== null) {
      const options = chatQueryOptions(selectedMailboxId, chatId);
      if (queryClient.getQueryData(options.queryKey) === undefined) {
        void Promise.allSettled([queryClient.query(options)]);
      }
    }
  }, [assistantAvailable, chatId, queryClient, selectedMailboxId]);
  useEffect(
    () =>
      appRuntime.reminderNotifications?.onOpen((event) => {
        void setMailboxSearch({
          mailbox: "inbox",
          mailboxId: event.mailboxId,
          messageId: null,
          reminderId: event.reminderId,
          threadId: null,
          workspace: null,
        });
      }),
    [setMailboxSearch]
  );
  useEffect((): (() => void) | undefined => {
    if (reminderRouteId) {
      const frame = requestAnimationFrame(() => {
        setAssistantTab("reminders");
        setReminderRequest({
          id: crypto.randomUUID(),
          mailboxId: selectedMailboxId ?? "",
          reminderId: reminderRouteId,
        });
        setAssistantOpened(true);
        setAssistantFocusRequest((current) => current + 1);
        setAssistantOpen(true);
        void setMailboxSearch({ reminderId: null });
      });
      return () => {
        cancelAnimationFrame(frame);
      };
    }
    return undefined;
  }, [reminderRouteId, selectedMailboxId, setMailboxSearch]);
  const assistantPanelId = useId();
  const assistantTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [assistantNarrow, setAssistantNarrow] = useState(false);
  const assistantAutoCollapsedRef = useRef(false);
  const agentWorkspace = useAgentWorkspace();
  const commandPalette = useCommandPalette();
  const { openKeyboardShortcuts } = useKeyboardShortcuts();
  const restoreAssistantTriggerFocus = () => {
    window.requestAnimationFrame(() => {
      const trigger = assistantTriggerRef.current;
      if (
        trigger?.isConnected === true &&
        trigger.getClientRects().length > 0
      ) {
        trigger.focus();
        return;
      }
      const visibleTrigger = [
        ...document.querySelectorAll<HTMLButtonElement>(
          "[data-assistant-launcher]"
        ),
        ...document.querySelectorAll<HTMLButtonElement>(
          'button[aria-label="Open sidebar"]'
        ),
      ].find((button) => button.getClientRects().length > 0);
      visibleTrigger?.focus();
    });
  };
  const revealWorkspace = ({ restoreFocus = true } = {}) => {
    if (assistantNarrow && assistantOpen) {
      assistantAutoCollapsedRef.current = false;
      if (
        restoreFocus &&
        document.activeElement?.closest("[data-assistant-sidebar]")
      ) {
        restoreAssistantTriggerFocus();
      }
      setAssistantOpen(false);
    }
  };
  const showReminders = useCallback(
    (request: ReminderOpenRequest | null) => {
      assistantAutoCollapsedRef.current = false;
      setAssistantTab("reminders");
      setReminderRequest(request);
      setAssistantOpened(true);
      setAssistantFocusRequest((current) => current + 1);
      setAssistantOpen(true);
    },
    [
      setAssistantTab,
      setReminderRequest,
      setAssistantOpened,
      setAssistantFocusRequest,
      setAssistantOpen,
    ]
  );
  const openReminders = useEffectEvent(() => {
    showReminders(null);
  });
  const openSearch = useEffectEvent(async (generation: number) => {
    const deadline = performance.now() + 2500;
    let reason = "Open a conversation list to search mail.";
    while (agentWorkspace?.control.isCurrent(generation) === true) {
      const commands =
        commandPalette?.getEntries().flatMap(([, entries]) => entries) ?? [];
      const search = commands.findLast(
        (command) => command.id === "focus-search" && !command.fallback
      );
      if (search?.state === "available") {
        if (assistantNarrow) {
          revealWorkspace({ restoreFocus: false });
          const frame = Promise.withResolvers<number>();
          requestAnimationFrame(frame.resolve);
          await frame.promise;
        }
        if (!agentWorkspace.control.isCurrent(generation)) {
          break;
        }
        await search.execute();
        return;
      }
      reason = search?.reason ?? reason;
      if (performance.now() >= deadline) {
        throw new Error(reason);
      }
      const pending = Promise.withResolvers<null>();
      window.setTimeout(() => {
        pending.resolve(null);
      }, 50);
      await pending.promise;
    }
    throw new Error("The request was stopped.");
  });
  useLayoutEffect((): (() => void) | undefined => {
    if (!agentWorkspace || !commandPalette) {
      return undefined;
    }
    const unregister = [
      agentWorkspace.registerPanel(
        "command-palette",
        commandPalette.requestOpen
      ),
      agentWorkspace.registerPanel("keyboard-shortcuts", openKeyboardShortcuts),
      agentWorkspace.registerPanel("mail-search", async (generation) => {
        await openSearch(generation);
      }),
      agentWorkspace.registerPanel("reminders", () => {
        openReminders();
      }),
    ];
    return () => {
      for (const remove of unregister) {
        remove();
      }
    };
  }, [agentWorkspace, commandPalette, openKeyboardShortcuts]);
  useLayoutEffect(() => {
    let closed = false;
    try {
      closed =
        localStorage.getItem("quieter:assistant-sidebar-closed") === "true";
    } catch {
      // Use the default sidebar layout when storage is unavailable.
    }
    const wide = window.matchMedia("(min-width: 80rem)").matches;
    // oxlint-disable-next-line react/set-state-in-effect -- Mount the chat when restoring an open sidebar.
    setAssistantOpened(wide && !closed);
    // oxlint-disable-next-line react/set-state-in-effect -- Restore the sidebar's initial visibility for the current viewport.
    setAssistantOpen(wide && !closed);
    assistantAutoCollapsedRef.current = !wide && !closed;
  }, []);
  const updateAssistantViewport = useEffectEvent((wide: boolean) => {
    setAssistantNarrow(!wide);
    if (!wide && assistantOpen) {
      if (
        document.activeElement instanceof HTMLElement &&
        document.activeElement.closest("[data-assistant-sidebar]") !== null
      ) {
        restoreAssistantTriggerFocus();
      }
      assistantAutoCollapsedRef.current = true;
      setAssistantOpen(false);
    } else if (wide && assistantAutoCollapsedRef.current) {
      assistantAutoCollapsedRef.current = false;
      setAssistantOpened(true);
      setAssistantOpen(true);
    }
  });
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 80rem)");
    const update = () => {
      updateAssistantViewport(desktop.matches);
    };
    update();
    desktop.addEventListener("change", update);
    return () => {
      desktop.removeEventListener("change", update);
    };
  }, []);
  let mailboxContent: ReactNode;
  if (!selectedMailboxId && isMailboxesPending) {
    mailboxContent = (
      <WorkspaceSection>
        <MobileHeader
          leading="sidebar"
          onLeadingClick={onOpenSidebar}
          title="Mail"
        />
        <output
          aria-label="Loading mailboxes"
          aria-live="polite"
          className="flex min-h-0 flex-1 items-center justify-center gap-3 px-6 text-body-sm text-muted-fg"
        >
          Loading mailboxes…
        </output>
      </WorkspaceSection>
    );
  } else if (!selectedMailboxId && isMailboxesError) {
    mailboxContent = (
      <WorkspaceSection>
        <MobileHeader
          leading="sidebar"
          onLeadingClick={onOpenSidebar}
          title="Mail"
        />
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Text role="alert" tone="muted">
            Could not load your mailboxes. Please try again.
          </Text>
          {onRetryMailboxes ? (
            <Button onClick={onRetryMailboxes} size="sm" type="button">
              Try again
            </Button>
          ) : null}
        </div>
      </WorkspaceSection>
    );
  } else if (!selectedMailboxId) {
    mailboxContent = (
      <NoMailboxWorkspace
        connectError={reconnectError}
        isConnectingGmail={isConnectingGmail}
        mailboxGroups={mailboxGroups}
        onConnectGmail={onConnectGmail}
      />
    );
  } else if (isComposeMailbox) {
    mailboxContent = (
      <Suspense
        fallback={
          <ComposeWorkspaceLoading
            onClose={onCloseSubview}
            onOpenSidebar={onOpenSidebar}
          />
        }
      >
        <ComposeWorkspace
          key={composeSession.key}
          initialDraft={
            composeSession.mailboxId === selectedMailboxId
              ? composeSession.draft
              : null
          }
          demoMode={isDemoMode}
          managedDemoMode={isManagedDemoMode}
          mailboxId={composeMailbox?.id ?? null}
          onClose={onCloseSubview}
          onRestoreUndoneSend={onRestoreUndoneSend}
          onSwitchSenderMailbox={onComposeSenderSwitch}
          onManageSnippets={onManageSnippets}
          onOpenSidebar={onOpenSidebar}
          persistDrafts={persistComposeDrafts}
          senderEmail={composeMailbox?.emailAddress ?? currentUserEmail}
          senderMailbox={composeMailbox}
          senderMailboxes={allInboxesActive ? senderMailboxes : undefined}
          signature={
            composeMailbox
              ? {
                  html: composeMailbox.signatureHtml ?? null,
                  text: composeMailbox.signatureText ?? null,
                }
              : signature
          }
        />
      </Suspense>
    );
  } else if (activeMailbox === null) {
    mailboxContent = (
      <div className="absolute inset-0 min-h-0 min-w-0 overflow-hidden">
        <Suspense
          fallback={<SnippetWorkspaceLoading onOpenSidebar={onOpenSidebar} />}
        >
          <SnippetWorkspace
            key={selectedMailboxId}
            mailboxId={selectedMailboxId}
            onOpenSidebar={onOpenSidebar}
          />
        </Suspense>
      </div>
    );
  } else if (allInboxesActive) {
    mailboxContent = (
      <CombinedMailPanels
        activeMailbox={activeMailbox}
        composeMailbox={composeMailbox}
        currentUserEmail={currentUserEmail}
        isDemoMode={isDemoMode}
        isManagedDemoMode={isManagedDemoMode}
        mailLayout={mailLayout}
        mailboxes={mailboxes}
        onComposeDraftRequested={onComposeDraftRequested}
        onManageSnippets={onManageSnippets}
        onOpenSidebar={onOpenSidebar}
        onReconnectMailbox={onReconnectMailbox}
        onSearch={onSearch}
        persistComposeDrafts={persistComposeDrafts}
        searchQuery={searchQuery}
        selectedMailboxId={selectedMailboxId}
        selectedMailboxProvider={selectedMailboxProvider}
        signature={signature}
        userId={userId}
      />
    );
  } else if (selectedMailboxNeedsReconnect) {
    const selectedMailbox = mailboxGroups
      .flatMap((group) => group.mailboxes)
      .find((mailbox) => mailbox.id === selectedMailboxId);
    const isReconnecting = reconnectingMailboxId === selectedMailboxId;
    mailboxContent = (
      <WorkspaceSection>
        <MobileHeader
          leading="sidebar"
          onLeadingClick={onOpenSidebar}
          title="Mailbox"
        >
          <AssistantSidebarTrigger />
        </MobileHeader>
        <div className="hidden shrink-0 justify-end px-4 pt-4 lg:flex">
          <AssistantSidebarTrigger />
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center px-8">
          <m.div
            className="max-w-md space-y-3 text-center"
            {...workspaceContentMotion}
          >
            <h1 className="text-body-lg font-medium text-fg">
              Reconnect Google
            </h1>
            <p className="text-body text-muted-fg">
              This account needs to reconnect through Google before quieter can
              load mail.
            </p>
            <div className="pt-1">
              <Button
                disabled={isReconnecting}
                onClick={() => {
                  onReconnectMailbox({
                    emailAddress: selectedMailbox?.emailAddress ?? "",
                    id: selectedMailboxId,
                  });
                }}
                type="button"
              >
                <Icon
                  aria-hidden
                  animation={isReconnecting ? "spin" : undefined}
                  icon={isReconnecting ? Loading03Icon : Mail01Icon}
                />
                Reconnect
              </Button>
              {reconnectError ? (
                <Text className="mt-3" tone="destructive">
                  {reconnectError}
                </Text>
              ) : null}
            </div>
          </m.div>
        </div>
      </WorkspaceSection>
    );
  } else if (
    selectedView === "rules" &&
    selectedMailboxProvider === "managed"
  ) {
    mailboxContent = (
      <WorkspaceSection>
        <MailboxOrganizer
          canManage={composeMailbox?.grantRole === "manager"}
          key={selectedMailboxId}
          mailboxId={selectedMailboxId}
          onOpenSidebar={onOpenSidebar}
          searchQuery={searchQuery}
        />
      </WorkspaceSection>
    );
  } else if (selectedView === "labels") {
    mailboxContent = (
      <WorkspaceSection key="labels-panel">
        <LabelsWorkspacePanel
          canManage={
            selectedMailboxProvider !== "managed" ||
            composeMailbox?.grantRole === "manager"
          }
          key={selectedMailboxId}
          mailboxId={selectedMailboxId}
          mailboxProvider={
            selectedMailboxProvider === "managed" ? "managed" : "gmail"
          }
          onClose={onCloseSubview}
          onOpenSidebar={onOpenSidebar}
        />
      </WorkspaceSection>
    );
  } else {
    mailboxContent = (
      <div
        className={cn(messagePanelsClassName, {
          "lg:grid-cols-1": onePanelDesktop,
        })}
      >
        <MailboxMessagesPanel
          headerAddon={
            interruptedDrafts.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button size="sm" variant="toolbar" />}
                >
                  Resume interrupted compose
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {interruptedDrafts.map((draft) => (
                    <DropdownMenuItem
                      key={draft.recoveryRevision ?? draft.recoveryEditorId}
                      onSelect={() => {
                        onComposeDraftRequested(draft);
                      }}
                    >
                      {draft.sendUncertain === true
                        ? "Check delivery"
                        : "Resume"}
                      {` ${draft.subject.trim() || draft.recipients.to.trim() || "message"}`}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : undefined
          }
          mailLayout={mailLayout}
          activeMailbox={activeMailbox}
          senderMailbox={composeMailbox}
          currentUserEmail={currentUserEmail}
          isDemoMode={isDemoMode}
          isManagedDemoMode={isManagedDemoMode}
          mailboxId={selectedMailboxId}
          mailboxProvider={selectedMailboxProvider ?? "gmail"}
          onComposeDraftRequested={onComposeDraftRequested}
          onManageSnippets={onManageSnippets}
          onOpenSidebar={onOpenSidebar}
          onSearchQueryChange={onSearch}
          persistComposeDrafts={persistComposeDrafts}
          searchQuery={searchQuery}
          signature={signature}
        />
      </div>
    );
  }

  const assistantContext = useMemo<
    ComponentProps<typeof AssistantSidebarContext>["value"]
  >(
    () =>
      selectedMailboxId && selectedMailboxProvider !== "api"
        ? {
            onCreateReminder: async (input) => {
              if (input.mailboxId !== selectedMailboxId) {
                await setMailboxSearch({
                  mailbox: "inbox",
                  mailboxId: input.mailboxId,
                  messageId: null,
                  threadId: null,
                });
              }
              showReminders({
                id: crypto.randomUUID(),
                mailboxId: input.mailboxId,
                target: input.target,
                title: input.title,
              });
            },
            onOpen: (trigger) => {
              assistantTriggerRef.current = trigger;
              assistantAutoCollapsedRef.current = false;
              setAssistantFocusRequest((request) => request + 1);
              setAssistantOpened(true);
              setAssistantOpen(true);
              try {
                localStorage.setItem(
                  "quieter:assistant-sidebar-closed",
                  "false"
                );
              } catch {
                // Opening remains available without persistent storage.
              }
            },
            onOpenReminders: async (trigger, mailboxId, selection) => {
              if (trigger) {
                assistantTriggerRef.current = trigger;
              }
              if (mailboxId && mailboxId !== selectedMailboxId) {
                await setMailboxSearch({
                  mailbox: "inbox",
                  mailboxId,
                  messageId: null,
                  threadId: null,
                });
              }
              showReminders(
                selection
                  ? {
                      id: crypto.randomUUID(),
                      mailboxId: mailboxId ?? selectedMailboxId,
                      ...(selection.kind === "edit"
                        ? { reminder: selection.reminder }
                        : { reminderId: selection.reminderId }),
                    }
                  : null
              );
            },
            open: assistantOpen,
            panelId: assistantPanelId,
          }
        : null,
    [
      assistantOpen,
      assistantPanelId,
      selectedMailboxId,
      selectedMailboxProvider,
      setAssistantFocusRequest,
      setAssistantOpen,
      setAssistantOpened,
      setMailboxSearch,
      showReminders,
    ]
  );

  return (
    <LazyMotion features={domAnimation}>
      <AssistantSidebarContext value={assistantContext}>
        <main className="pt-safe pr-safe pb-safe pl-safe relative isolate flex h-dvh min-h-0 flex-col overflow-hidden text-fg lg:p-0">
          <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
            <Activity mode={calendarActive ? "hidden" : "visible"}>
              {selectedMailboxId || isMailboxesPending || isMailboxesError ? (
                <MailSidebar
                  accountLabel={accountLabel}
                  userId={userId}
                  allInboxesActive={allInboxesActive}
                  groups={mailboxGroups}
                  isLoadingMailboxes={isMailboxesPending}
                  onComposeNewMail={onComposeNewMail}
                  onMobileOpenChange={onMobileOpenChange}
                  onReorderMailboxSwitcher={onReorderMailboxSwitcher}
                  onReconnectMailbox={onReconnectMailbox}
                  onSearch={onSearch}
                  onManageLabels={(sourceMailboxId) => {
                    if (sourceMailboxId) {
                      void setMailboxSearch({
                        chatId:
                          sourceMailboxId === selectedMailboxId
                            ? undefined
                            : null,
                        mailbox: "inbox",
                        mailboxId: sourceMailboxId,
                        messageId: null,
                        query: null,
                        threadId: null,
                        view: "labels",
                        workspace: null,
                      });
                    } else {
                      onSelectView("labels");
                    }
                  }}
                  onSelectMailbox={onSelectMailbox}
                  onSelectMailboxId={onSelectMailboxId}
                  onSelectView={onSelectView}
                  reconnectingMailboxId={reconnectingMailboxId}
                  searchQuery={searchQuery}
                  selectedMailbox={mailViewActive ? activeMailbox : null}
                  isSnippetMailbox={isSnippetMailbox}
                  selectedMailboxId={selectedMailboxId}
                  selectedMailboxProvider={selectedMailboxProvider}
                  selectedView={
                    isComposeMailbox || isSnippetMailbox
                      ? undefined
                      : selectedView
                  }
                  isMobileOpen={layoutState.isMobileSidebarOpen}
                />
              ) : null}
            </Activity>

            <WorkspaceDock
              contentInert={assistantNarrow}
              open={assistantOpen}
              sidebar={
                selectedMailboxId && selectedMailboxProvider !== "api" ? (
                  <AssistantSidebar
                    tab={assistantTab}
                    onTabChange={setAssistantTab}
                    reminderRequest={
                      reminderRequest?.mailboxId === selectedMailboxId
                        ? reminderRequest
                        : null
                    }
                    demo={isDemoMode || isManagedDemoMode}
                    mailboxId={selectedMailboxId}
                    id={assistantPanelId}
                    focusRequest={assistantFocusRequest}
                    open={assistantOpen}
                    activeChatId={chatId}
                    chats={chats.map((chat) => ({
                      ...chat,
                      title: chat.title ?? "New chat",
                    }))}
                    onChatSelect={(id) => {
                      agentWorkspace?.control.cancel();
                      onSelectChat(id);
                    }}
                    onNewChat={() => {
                      agentWorkspace?.control.cancel();
                      onCreateChat();
                    }}
                    onDeleteChat={(deletedChatId) => {
                      agentWorkspace?.control.cancel();
                      onDeleteChat(deletedChatId);
                    }}
                    onRenameChat={onRenameChat}
                    onMinimize={() => {
                      assistantAutoCollapsedRef.current = false;
                      setAssistantOpen(false);
                      try {
                        localStorage.setItem(
                          "quieter:assistant-sidebar-closed",
                          "true"
                        );
                      } catch {
                        // Closing remains available without persistent storage.
                      }
                      restoreAssistantTriggerFocus();
                    }}
                  >
                    {assistantOpened ? (
                      <>
                        {allInboxesActive && (
                          <p className="border-b border-border px-4 py-2 text-caption text-muted-fg">
                            Assistant for{" "}
                            {mailboxes
                              .find(
                                (mailbox) => mailbox.id === selectedMailboxId
                              )
                              ?.displayName?.trim() || currentUserEmail}
                          </p>
                        )}
                        <MailboxChat
                          docked
                          visible={assistantOpen && assistantTab === "chat"}
                          activeMailbox={activeMailbox ?? "inbox"}
                          query={searchQuery}
                          chatId={chatId}
                          draftChatKey={draftChatKey}
                          mailboxId={selectedMailboxId}
                          mailboxOrganizationId={
                            mailboxGroups.find((group) =>
                              group.mailboxes.some(
                                (mailbox) => mailbox.id === selectedMailboxId
                              )
                            )?.id ?? ""
                          }
                          onChatIdChange={onChatIdChange}
                          onRevealWorkspace={revealWorkspace}
                        />
                      </>
                    ) : null}
                  </AssistantSidebar>
                ) : null
              }
            >
              <Activity mode={calendarActive ? "visible" : "hidden"}>
                <Suspense
                  fallback={
                    <p className="p-6 text-body-sm text-muted-fg">
                      Loading calendar…
                    </p>
                  }
                >
                  <CalendarWorkspace
                    isMobileSidebarOpen={layoutState.isMobileSidebarOpen}
                    onMobileSidebarOpenChange={onMobileOpenChange}
                    userId={userId}
                  />
                </Suspense>
              </Activity>
              <Activity mode={calendarActive ? "hidden" : "visible"}>
                <div className="relative min-h-0 flex-1">{mailboxContent}</div>
              </Activity>
            </WorkspaceDock>
          </div>
        </main>
      </AssistantSidebarContext>
    </LazyMotion>
  );
};

export const MailboxWorkspaceContent = (
  props: MailboxWorkspaceContentProps
) => (
  <AgentWorkspaceProvider
    mailboxId={props.selectedMailboxId ?? ""}
    mailboxProvider={props.selectedMailboxProvider}
    onComposeDraftRequested={props.onComposeDraftRequested}
  >
    <MailboxWorkspaceContentInner {...props} />
  </AgentWorkspaceProvider>
);
