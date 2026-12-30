"use client";

import { LoadingPage } from "@quieter/app/components/loading-page";
import { mailFeatures } from "@quieter/app/env";
import type { RestoreUndoneDraft } from "@quieter/app/features/compose/components/held-send-toast";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { parseMailtoComposeDraft } from "@quieter/app/features/compose/domain/mailto";
import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { MailboxWorkspaceContent } from "@quieter/app/features/mailbox/components/mailbox-workspace/mailbox-workspace-content";
import {
  useMailSubviewNavigation,
  useMailSearchFolder,
  useMailWorkspaceRouteSearch,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { useMailboxSelection } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-selection";
import { useWorkspaceUiState } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-workspace-ui-state";
import {
  loadComposeWorkspace,
  loadSnippetWorkspace,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders";
import type { MailboxWorkspaceView } from "@quieter/app/features/mailbox/domain/mailbox-workspace-view";
import {
  isUnifiedMailboxIncluded,
  useUnifiedInboxPreferences,
} from "@quieter/app/features/mailbox/domain/unified-inbox";
import {
  resolveDefaultViewSearch,
  useDefaultView,
} from "@quieter/app/features/settings/domain/default-view-setting";
import { useDemoModeEnabled } from "@quieter/app/features/settings/domain/demo-mode-setting";
import { useManagedDemoModeEnabled } from "@quieter/app/features/settings/domain/managed-demo-mode-setting";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { warmCalendarDestination } from "@quieter/app/lib/background-prefetch";
import {
  chatQueryOptions,
  chatsQueryOptions,
  getChatQueryKey,
  getChatsQueryKey,
} from "@quieter/app/lib/chat-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { openGoogleAccountLink } from "@quieter/app/lib/google-account-link";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc } from "@quieter/app/lib/orpc";
import { getErrorMessage } from "@quieter/app/lib/orpc-errors";
import { usePreviewPersona } from "@quieter/app/lib/preview-personas";
import { inboxRouteApi } from "@quieter/app/lib/route-apis";
import { isWorkspaceStart, resolveWorkspace } from "@quieter/app/route-search";
import { appRuntime } from "@quieter/app/runtime";
import { toast } from "@quieter/ui/toast";
import { useHotkey } from "@tanstack/react-hotkeys";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Navigate, useRouter } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { AuthorizedSessionContext } from "../../../components/authorized-session-context";
import { useMailActionUndo } from "./mail-action-undo";
import { MessageLinkRedirect } from "./mailbox-workspace/message-link-redirect";
import {
  isMailboxSupportedByProvider,
  useMailboxCommands,
} from "./use-mailbox-commands";

type MailboxWorkspaceProps = {
  user: {
    defaultWorkspace?: "mail" | "console" | null;
    id?: string | null;
    email?: string | null;
    name?: string | null;
    sessionId?: string | null;
  };
};

const useChatActions = ({
  selectedMailboxId,
  setMailboxSearch,
}: {
  selectedMailboxId: string | null;
  setMailboxSearch: ReturnType<
    typeof useMailWorkspaceRouteSearch
  >["setMailboxSearch"];
}) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const renameChatMutation = useMutation({
    ...orpc.chat.rename.mutationOptions(),
    onSuccess: (updatedChat, variables) => {
      queryClient.setQueryData(
        chatQueryOptions(variables.mailboxId, variables.chatId).queryKey,
        (current) =>
          current === undefined
            ? undefined
            : {
                ...current,
                title: updatedChat.title,
                updatedAt: updatedChat.updatedAt,
              }
      );
      queryClient.setQueryData(
        chatsQueryOptions(variables.mailboxId).queryKey,
        (current) =>
          current === undefined
            ? undefined
            : {
                ...current,
                pages: current.pages.map((page) => ({
                  ...page,
                  items: page.items.map((chat) =>
                    chat.id === updatedChat.id
                      ? { ...chat, title: updatedChat.title }
                      : chat
                  ),
                })),
              }
      );
      void queryClient.invalidateQueries({
        queryKey: getChatsQueryKey(variables.mailboxId),
      });
    },
  });
  const deleteChatMutation = useMutation({
    ...orpc.chat.delete.mutationOptions(),
    onSuccess: (_result, variables) => {
      queryClient.removeQueries({
        queryKey: getChatQueryKey(variables.mailboxId, variables.chatId),
      });
      const listOptions = chatsQueryOptions(variables.mailboxId);
      queryClient.setQueryData(listOptions.queryKey, (current) =>
        current === undefined
          ? undefined
          : {
              ...current,
              pages: current.pages.map((page) => ({
                ...page,
                items: page.items.filter(
                  (chat) => chat.id !== variables.chatId
                ),
              })),
            }
      );
      void queryClient.invalidateQueries({
        queryKey: getChatsQueryKey(variables.mailboxId),
      });
    },
  });

  const handleDeleteChat = async (deletedChatId: string) => {
    if (selectedMailboxId === null || selectedMailboxId === "") {
      return;
    }

    const { mailboxId: routeMailboxId } = router.state.location.search;

    await deleteChatMutation.mutateAsync({
      chatId: deletedChatId,
      mailboxId: selectedMailboxId,
    });

    const currentSearch = router.state.location.search;
    if (
      currentSearch.mailboxId === routeMailboxId &&
      currentSearch.chatId === deletedChatId
    ) {
      await setMailboxSearch({
        chatId:
          queryClient
            .getQueryData(chatsQueryOptions(selectedMailboxId).queryKey)
            ?.pages.find((page) => page.items.length > 0)?.items[0]?.id ?? null,
      }).catch((error: unknown) => {
        toastError(error, { boundary: "assistant-history-navigation" });
      });
    }
  };

  return {
    handleDeleteChat,
    handleRenameChat: async (chatId: string, title: string) => {
      if (selectedMailboxId === null || selectedMailboxId === "") {
        return;
      }
      await renameChatMutation.mutateAsync({
        chatId,
        mailboxId: selectedMailboxId,
        title,
      });
    },
  };
};

type SetMailboxSearch = ReturnType<
  typeof useMailWorkspaceRouteSearch
>["setMailboxSearch"];
type MailboxProvider = "api" | "gmail" | "managed" | null;

const useMailboxWorkspaceCompose = ({
  canComposeNew,
  newComposeMailboxId,
  selectedMailboxId,
  isComposeMailbox,
  view,
  setMailboxSearch,
}: {
  canComposeNew: boolean;
  newComposeMailboxId: string | null;
  selectedMailboxId: string | null;
  isComposeMailbox: boolean;
  view: MailboxWorkspaceView;
  setMailboxSearch: SetMailboxSearch;
}) => {
  const [composeSession, setComposeSession] = useState<{
    key: number;
    draft: ComposeDraftState | null;
    mailboxId: string | null;
  }>({
    draft: null,
    key: 0,
    mailboxId: selectedMailboxId,
  });
  const [switchingSenderTo, setSwitchingSenderTo] = useState<string | null>(
    null
  );
  if (switchingSenderTo !== null && selectedMailboxId === switchingSenderTo) {
    setSwitchingSenderTo(null);
  }
  if (
    isComposeMailbox &&
    switchingSenderTo === null &&
    composeSession.mailboxId !== selectedMailboxId
  ) {
    setComposeSession({
      draft: null,
      key: composeSession.key + 1,
      mailboxId: selectedMailboxId,
    });
  }
  const launchedMailtoRef = useRef<string | null>(null);
  const allInboxesActive = view === "all-inboxes";

  const openComposeWorkspace = (
    draft: ComposeDraftState | null,
    draftMailboxId = selectedMailboxId,
    consumeMailto = false
  ) => {
    if (isComposeMailbox || (draft === null && !canComposeNew)) {
      return;
    }
    void loadComposeWorkspace();
    const nextMailboxId =
      draft === null && allInboxesActive ? newComposeMailboxId : draftMailboxId;
    setComposeSession((session) => ({
      draft,
      key: session.key + 1,
      mailboxId: nextMailboxId,
    }));
    void setMailboxSearch({
      compose: consumeMailto ? null : undefined,
      mailbox: "compose",
      mailboxId: nextMailboxId,
      mailto: consumeMailto ? null : undefined,
      messageId: null,
      threadId: null,
      view: allInboxesActive ? view : "inbox",
    });
  };

  const switchComposeSenderMailbox = async (nextMailboxId: string) => {
    if (!isComposeMailbox || nextMailboxId === selectedMailboxId) {
      return;
    }
    const previousMailboxId = composeSession.mailboxId;
    setSwitchingSenderTo(nextMailboxId);
    setComposeSession((session) => ({
      ...session,
      mailboxId: nextMailboxId,
    }));
    try {
      await setMailboxSearch({
        chatId: null,
        mailboxId: nextMailboxId,
        messageId: null,
        query: null,
        threadId: null,
      });
    } catch (error) {
      setComposeSession((session) => ({
        ...session,
        mailboxId: previousMailboxId,
      }));
      setSwitchingSenderTo(null);
      throw error;
    }
  };

  // Undo can finish after the composer has closed and this host re-rendered,
  // so the restore callback reads the latest state instead of its closure.
  const restoreTargetRef = useRef({
    isComposeMailbox,
    mounted: false,
    openComposeWorkspace,
  });
  useLayoutEffect(() => {
    restoreTargetRef.current = {
      isComposeMailbox,
      mounted: true,
      openComposeWorkspace,
    };
  });
  useEffect(
    () => () => {
      restoreTargetRef.current.mounted = false;
    },
    []
  );
  const handleRestoreUndoneSend: RestoreUndoneDraft = (
    draft,
    draftMailboxId
  ) => {
    const target = restoreTargetRef.current;
    if (!target.mounted || target.isComposeMailbox) {
      return false;
    }
    target.openComposeWorkspace(draft, draftMailboxId);
    return true;
  };

  return {
    composeSession,
    handleRestoreUndoneSend,
    launchedMailtoRef,
    openComposeWorkspace,
    switchComposeSenderMailbox,
  };
};

const useMailboxWorkspaceRouteEffects = ({
  activeMailbox,
  chatId,
  compose,
  importantMailEnabled,
  isCompletingGmailConnection,
  isComposeMailbox,
  isSandboxMode,
  isSnippetMailbox,
  isStartupRoute,
  isWorkspaceReady,
  launchedMailtoRef,
  mailboxId,
  mailboxes,
  mailto,
  mailboxesPending,
  newComposeMailboxId,
  openComposeWorkspace,
  queryClient,
  selectedMailboxId,
  selectedMailboxProvider,
  setMailboxSearch,
  view,
}: {
  activeMailbox: MailboxCategory;
  chatId: string | null | undefined;
  compose: string | null | undefined;
  importantMailEnabled: boolean;
  isCompletingGmailConnection: boolean;
  isComposeMailbox: boolean;
  isSandboxMode: boolean;
  isSnippetMailbox: boolean;
  isStartupRoute: boolean;
  isWorkspaceReady: boolean;
  launchedMailtoRef: { current: string | null };
  mailboxId: string | null | undefined;
  mailboxes: ReturnType<typeof useMailboxSelection>["mailboxes"];
  mailto: string | null | undefined;
  mailboxesPending: boolean;
  newComposeMailboxId: string | null;
  openComposeWorkspace: (
    draft: ComposeDraftState | null,
    draftMailboxId?: string | null,
    consumeMailto?: boolean
  ) => void;
  queryClient: ReturnType<typeof useQueryClient>;
  selectedMailboxId: string | null;
  selectedMailboxProvider: MailboxProvider;
  setMailboxSearch: SetMailboxSearch;
  view: MailboxWorkspaceView;
}) => {
  useEffect((): (() => void) | undefined => {
    if (!isCompletingGmailConnection) {
      return undefined;
    }

    let cancelled = false;
    const refetchMailboxes = async () => {
      try {
        await queryClient.refetchQueries({
          exact: true,
          queryKey: getMailboxesQueryKey(),
          type: "active",
        });
        if (!cancelled) {
          void setMailboxSearch({ mailboxId });
        }
      } catch {
        // The mailbox query exposes its own error state.
      }
    };
    void refetchMailboxes();

    return () => {
      cancelled = true;
    };
  }, [isCompletingGmailConnection, mailboxId, queryClient, setMailboxSearch]);

  useLayoutEffect(() => {
    if (
      !isWorkspaceReady ||
      isStartupRoute ||
      isCompletingGmailConnection ||
      (!isSandboxMode && mailboxesPending)
    ) {
      return;
    }
    if (compose === "mailto" && mailto) {
      return;
    }

    const trimmedMailboxId = mailboxId?.trim();
    const normalizedMailboxId =
      trimmedMailboxId === undefined || trimmedMailboxId === ""
        ? null
        : trimmedMailboxId;
    const nextMailboxId =
      view === "all-inboxes" && selectedMailboxProvider === "api"
        ? (mailboxes.find((mailbox) => mailbox.provider !== "api")?.id ??
          selectedMailboxId)
        : selectedMailboxId;
    if (normalizedMailboxId === nextMailboxId) {
      return;
    }

    void setMailboxSearch({
      chatId: null,
      mailboxId: nextMailboxId,
      messageId: null,
      view,
    });
  }, [
    compose,
    isCompletingGmailConnection,
    isSandboxMode,
    isStartupRoute,
    isWorkspaceReady,
    mailboxId,
    mailboxes,
    mailboxesPending,
    mailto,
    selectedMailboxId,
    selectedMailboxProvider,
    setMailboxSearch,
    view,
  ]);

  useLayoutEffect(() => {
    if (selectedMailboxProvider === "api" && chatId) {
      void setMailboxSearch({ chatId: null });
    }
  }, [chatId, selectedMailboxProvider, setMailboxSearch]);

  useLayoutEffect(() => {
    const importantHidden =
      activeMailbox === "important" && !importantMailEnabled;
    if (
      isStartupRoute ||
      isComposeMailbox ||
      isSnippetMailbox ||
      (importantHidden && !isWorkspaceReady) ||
      (view === "all-inboxes" && !importantHidden)
    ) {
      return;
    }
    if (
      !importantHidden &&
      isMailboxSupportedByProvider(selectedMailboxProvider, activeMailbox)
    ) {
      return;
    }

    void setMailboxSearch({
      mailbox:
        selectedMailboxProvider === "api" && view !== "all-inboxes"
          ? "sent"
          : "inbox",
      messageId: null,
    });
  }, [
    activeMailbox,
    importantMailEnabled,
    isComposeMailbox,
    isSnippetMailbox,
    isStartupRoute,
    isWorkspaceReady,
    selectedMailboxProvider,
    setMailboxSearch,
    view,
  ]);

  useLayoutEffect(() => {
    if (
      compose !== "mailto" ||
      mailto === null ||
      mailto === undefined ||
      mailto === ""
    ) {
      launchedMailtoRef.current = null;
      return;
    }
    if (
      !isWorkspaceReady ||
      isComposeMailbox ||
      launchedMailtoRef.current === mailto
    ) {
      return;
    }

    const draft = parseMailtoComposeDraft(mailto);
    if (draft && newComposeMailboxId === null) {
      return;
    }
    launchedMailtoRef.current = mailto;
    if (draft) {
      openComposeWorkspace(draft, newComposeMailboxId, true);
    } else {
      toast.error("This mail link could not be opened.");
      void setMailboxSearch({ compose: null, mailto: null });
    }
  }, [
    compose,
    isComposeMailbox,
    isWorkspaceReady,
    launchedMailtoRef,
    mailto,
    newComposeMailboxId,
    openComposeWorkspace,
    setMailboxSearch,
  ]);
};

const useMailboxWorkspaceActions = ({
  activeMailbox,
  importantMailEnabled,
  isComposeMailbox,
  isSnippetMailbox,
  mailboxes,
  openComposeWorkspace,
  query,
  queryClient,
  selectedMailboxId,
  selectedMailboxProvider,
  setMailboxSearch,
  view,
}: {
  activeMailbox: MailboxCategory;
  importantMailEnabled: boolean;
  isComposeMailbox: boolean;
  isSnippetMailbox: boolean;
  mailboxes: {
    id: string;
    provider: Exclude<MailboxProvider, null>;
    importantMailEnabled?: boolean;
  }[];
  openComposeWorkspace: (draft: ComposeDraftState | null) => void;
  query: string | null;
  queryClient: ReturnType<typeof useQueryClient>;
  selectedMailboxId: string | null;
  selectedMailboxProvider: MailboxProvider;
  setMailboxSearch: SetMailboxSearch;
  view: MailboxWorkspaceView;
}) => {
  const [draftChatKey, setDraftChatKey] = useState(() => crypto.randomUUID());
  const [gmailReconnectError, setGmailReconnectError] = useState<string | null>(
    null
  );
  const [isStartingGmailConnection, setIsStartingGmailConnection] =
    useState(false);
  const [startingReconnectMailboxId, setStartingReconnectMailboxId] = useState<
    string | null
  >(null);
  const searchFolder = useMailSearchFolder();
  const allInboxesActive = view === "all-inboxes";

  const applySearch = (nextQuery: string) => {
    const normalizedQuery = nextQuery.trim();

    if (normalizedQuery === (query ?? "").trim()) {
      void setMailboxSearch({ messageId: null });
      return;
    }

    void setMailboxSearch({
      messageId: null,
      query: normalizedQuery === "" ? null : normalizedQuery,
      view,
    });
  };

  const selectMailbox = (mailbox: MailboxCategory) => {
    if (mailbox === "important" && !importantMailEnabled) {
      return;
    }
    if (
      !isSnippetMailbox &&
      !isComposeMailbox &&
      mailbox === activeMailbox &&
      !query &&
      view === "inbox"
    ) {
      return;
    }
    void setMailboxSearch({
      mailbox,
      messageId: null,
      query: null,
      view: allInboxesActive ? "all-inboxes" : "inbox",
    });
  };

  const selectView = (nextView: MailboxWorkspaceView) => {
    const resolvedView = nextView;
    if (resolvedView === view && !isComposeMailbox && !isSnippetMailbox) {
      return;
    }
    void setMailboxSearch({
      mailbox:
        resolvedView === "all-inboxes" ||
        resolvedView === "labels" ||
        resolvedView === "rules" ||
        resolvedView === "actions"
          ? "inbox"
          : undefined,
      mailboxId:
        resolvedView === "all-inboxes" && selectedMailboxProvider === "api"
          ? (mailboxes.find((mailbox) => mailbox.provider !== "api")?.id ??
            selectedMailboxId)
          : undefined,
      messageId: null,
      query: null,
      view: resolvedView,
    });
  };

  const selectMailboxFromHotkey = (mailbox: MailboxCategory) => {
    const effectiveProvider =
      allInboxesActive && selectedMailboxProvider === "api"
        ? (mailboxes.find((item) => item.provider !== "api")?.provider ??
          selectedMailboxProvider)
        : selectedMailboxProvider;
    if (!isMailboxSupportedByProvider(effectiveProvider, mailbox)) {
      return;
    }
    selectMailbox(mailbox);
  };

  const reconnectMailbox = async (mailbox: {
    emailAddress: string;
    id: string;
  }) => {
    setGmailReconnectError(null);
    setStartingReconnectMailboxId(mailbox.id);

    try {
      await openGoogleAccountLink({
        mailboxId: mailbox.id,
        queryClient,
        returnTo:
          `${window.location.pathname}${window.location.search}${window.location.hash}` ||
          "/",
      });
      if (appRuntime.platform === "desktop") {
        setStartingReconnectMailboxId(null);
      }
    } catch (error) {
      setStartingReconnectMailboxId(null);
      setGmailReconnectError(
        getErrorMessage(error, "Could not start Google reconnect.")
      );
    }
  };

  const connectGmail = async () => {
    setGmailReconnectError(null);
    setIsStartingGmailConnection(true);

    try {
      await openGoogleAccountLink({
        queryClient,
        returnTo:
          `${window.location.pathname}${window.location.search}${window.location.hash}` ||
          "/",
      });
      if (appRuntime.platform === "desktop") {
        setIsStartingGmailConnection(false);
      }
    } catch (error) {
      setIsStartingGmailConnection(false);
      setGmailReconnectError(
        getErrorMessage(error, "Could not start Gmail connection.")
      );
    }
  };

  const createChat = () => {
    setDraftChatKey(crypto.randomUUID());
    void setMailboxSearch({ chatId: null });
  };

  const selectChat = (nextChatId: string) => {
    void setMailboxSearch({ chatId: nextChatId });
  };

  const changeChatId = (nextChatId: string | null) => {
    void setMailboxSearch({ chatId: nextChatId });
  };

  const selectMailboxId = (nextMailboxId: string) => {
    if (nextMailboxId === selectedMailboxId && !allInboxesActive) {
      return;
    }
    const nextMailbox = mailboxes.find(
      (availableMailbox) => availableMailbox.id === nextMailboxId
    );
    const nextMailboxProvider = nextMailbox?.provider;
    let nextMailboxCategory: MailboxCategory | undefined;
    if (nextMailboxProvider === "api") {
      nextMailboxCategory = "sent";
    } else if (allInboxesActive) {
      nextMailboxCategory = "inbox";
    }
    let nextView: MailboxWorkspaceView | undefined;
    if (nextMailboxProvider === "api" || view === "all-inboxes") {
      nextView = "inbox";
    }
    setDraftChatKey(crypto.randomUUID());
    void setMailboxSearch({
      chatId: null,
      mailbox: nextMailboxCategory,
      mailboxId: nextMailboxId,
      messageId: null,
      query: nextMailboxProvider === selectedMailboxProvider ? undefined : null,
      searchFolder:
        searchFolder === "important" &&
        nextMailbox?.importantMailEnabled === false
          ? null
          : undefined,
      view: nextView,
    });
  };

  const createComposeDraft = () => {
    if (selectedMailboxProvider !== "api") {
      openComposeWorkspace(null);
    }
  };

  const manageSnippets = () => {
    void loadSnippetWorkspace();
    void setMailboxSearch({
      mailbox: "snippets",
      messageId: null,
      threadId: null,
      view: "inbox",
    });
  };

  return {
    applySearch,
    changeChatId,
    connectGmail,
    createChat,
    createComposeDraft,
    draftChatKey,
    gmailReconnectError,
    isStartingGmailConnection,
    manageSnippets,
    reconnectMailbox,
    reconnectingMailboxId: startingReconnectMailboxId,
    resetDraftChatKey: () => {
      setDraftChatKey(crypto.randomUUID());
    },
    selectChat,
    selectMailbox,
    selectMailboxFromHotkey,
    selectMailboxId,
    selectView,
  };
};

const useMailboxWorkspaceHotkeys = ({
  isWorkspaceReady,
  openComposeWorkspace,
  selectMailboxFromHotkey,
  selectedMailboxId,
  selectedMailboxProvider,
}: {
  isWorkspaceReady: boolean;
  openComposeWorkspace: (draft: ComposeDraftState | null) => void;
  selectMailboxFromHotkey: (mailbox: MailboxCategory) => void;
  selectedMailboxId: string | null;
  selectedMailboxProvider: MailboxProvider;
}) => {
  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  const enabled =
    characterShortcutsEnabled && isWorkspaceReady && selectedMailboxId !== null;

  useHotkey(
    "C",
    (event) => {
      if (
        selectedMailboxId === null ||
        selectedMailboxProvider === "api" ||
        !claimAppShortcut(event)
      ) {
        return;
      }
      openComposeWorkspace(null);
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );

  useHotkey(
    ["G", "I"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("inbox");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );
  useHotkey(
    ["G", "T"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("sent");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );
  useHotkey(
    ["G", "D"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("drafts");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );
  useHotkey(
    ["G", "U"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("unread");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );
  useHotkey(
    ["G", "S"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("spam");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );
  useHotkey(
    ["G", "R"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("trash");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );
  useHotkey(
    ["G", "M"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("important");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );
  useHotkey(
    ["G", "E"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("done");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, enabled, ignoreInputs: true }
  );
  useHotkey(
    ["G", "L"],
    (event) => {
      if (claimAppShortcut(event)) {
        selectMailboxFromHotkey("later");
      }
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      enabled: enabled && mailFeatures.deferredDelivery,
      ignoreInputs: true,
    }
  );
};

type MailboxWorkspaceContentProps = ComponentProps<
  typeof MailboxWorkspaceContent
>;
type MailboxWorkspaceBodyProps = Omit<
  MailboxWorkspaceContentProps,
  | "activeMailbox"
  | "currentUserEmail"
  | "draftChatKey"
  | "persistComposeDrafts"
  | "searchQuery"
> & {
  activeMailbox: MailboxCategory;
  draftChatKey: string;
  isSnippetMailbox: boolean;
  query: string;
  selectedMailbox: {
    emailAddress: string;
  } | null;
};

const MailboxWorkspaceBody = ({
  activeMailbox,
  draftChatKey,
  isComposeMailbox,
  isManagedDemoMode,
  isSnippetMailbox,
  query,
  selectedMailbox,
  ...contentProps
}: MailboxWorkspaceBodyProps) => (
  <MailboxWorkspaceContent
    {...contentProps}
    activeMailbox={isSnippetMailbox || isComposeMailbox ? null : activeMailbox}
    draftChatKey={draftChatKey}
    isComposeMailbox={isComposeMailbox}
    isSnippetMailbox={isSnippetMailbox}
    isManagedDemoMode={isManagedDemoMode}
    persistComposeDrafts={contentProps.selectedMailboxProvider !== "api"}
    searchQuery={query.trim()}
    currentUserEmail={selectedMailbox?.emailAddress ?? null}
  />
);

export const MailboxWorkspace = ({ user }: MailboxWorkspaceProps) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  // oxlint-disable-next-line react/hook-use-state -- Keep the entry URL for startup preferences throughout the mounted workspace.
  const [initialSearch] = useState(() => router.state.location.searchStr);
  const startupViewAppliedRef = useRef(false);
  const defaultView = useDefaultView(user.id ?? "");
  const { excludedIds } = useUnifiedInboxPreferences(user.id ?? "");
  const session = useContext(AuthorizedSessionContext);
  const {
    activeMailbox: routeMailbox,
    chatId,
    compose,
    gmailLink,
    isComposeMailbox,
    isSnippetMailbox,
    mailboxId,
    mailto,
    opensDefaultMailbox,
    query,
    setMailboxSearch,
    view: requestedView,
    workspace,
  } = useMailWorkspaceRouteSearch();
  const closeMailSubview = useMailSubviewNavigation();
  const { isMobileSidebarOpen, setIsMobileSidebarOpen } = useWorkspaceUiState();
  const isDemoMode = useDemoModeEnabled();
  const isManagedDemoMode = useManagedDemoModeEnabled();
  const previewPersona = usePreviewPersona();
  const [browserPreferencesReady, setBrowserPreferencesReady] = useState(false);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Browser-backed mailbox preferences must hydrate before consuming a mailto request.
    setBrowserPreferencesReady(true);
  }, []);
  const isEmptyPreviewPersona = previewPersona === "empty";
  const isSandboxMode =
    isDemoMode || isManagedDemoMode || isEmptyPreviewPersona;
  const {
    defaultMailboxId,
    mailboxGroups,
    mailboxes,
    mailboxesQuery,
    selectedMailboxId,
    selectedMailboxProvider,
    selectedMailboxNeedsReconnect,
    updateMailboxSwitcherOrderMutation,
  } = useMailboxSelection({
    isDemoMode,
    isEmptyPreviewPersona,
    isManagedDemoMode,
    mailboxId,
    queryClient,
  });
  const linkedMessage = inboxRouteApi.useSearch({
    select: (search) =>
      search.mailbox === undefined && search.messageId && search.threadId
        ? { messageId: search.messageId, threadId: search.threadId }
        : null,
    structuralSharing: true,
  });
  const requestedMailbox =
    linkedMessage && selectedMailboxProvider === "api" ? "sent" : routeMailbox;
  const openConsole =
    mailFeatures.managed &&
    !isSandboxMode &&
    opensDefaultMailbox &&
    resolveWorkspace({
      groups: mailboxGroups,
      preference: user.defaultWorkspace,
      search: initialSearch,
    }) === "console";
  const startupSearch = opensDefaultMailbox
    ? resolveDefaultViewSearch({
        search: initialSearch,
        view: defaultView,
      })
    : null;
  const isStartupRoute = startupSearch !== null;
  const firstInboxMailboxId =
    mailboxes.find((mailbox) => isUnifiedMailboxIncluded(mailbox, [], "inbox"))
      ?.id ?? null;
  const opensAllInboxes =
    isStartupRoute && defaultMailboxId === null && firstInboxMailboxId !== null;
  const view = opensAllInboxes ? "all-inboxes" : requestedView;
  const importantMailEnabled =
    view === "all-inboxes"
      ? mailboxes.some((record) =>
          isUnifiedMailboxIncluded(record, excludedIds, "important")
        )
      : mailboxes.find((record) => record.id === selectedMailboxId)
          ?.importantMailEnabled !== false;
  const activeMailbox =
    requestedMailbox === "important" && !importantMailEnabled
      ? "inbox"
      : requestedMailbox;
  const chatHistory = useInfiniteQuery(
    chatsQueryOptions(
      !mailFeatures.assistant ||
        isSandboxMode ||
        selectedMailboxProvider === "api"
        ? null
        : selectedMailboxId
    )
  );
  const isCompletingGmailConnection =
    gmailLink === "complete" && !isSandboxMode;
  const hasAuthorizedSession =
    session.kind === "authorized" && session.userId === user.id;
  const isMailboxesPending =
    !isSandboxMode && (mailboxesQuery.isPending || isCompletingGmailConnection);
  const isMailboxesError =
    !isSandboxMode && mailboxesQuery.isError && !mailboxesQuery.hasData;
  const isWorkspaceReady =
    browserPreferencesReady &&
    hasAuthorizedSession &&
    (isSandboxMode || (!isMailboxesPending && !isMailboxesError));
  const sessionUserId =
    session.kind === "authorized" ? session.userId : undefined;
  const sessionId =
    session.kind === "authorized" ? session.sessionId : undefined;
  const writableMailboxes = mailboxes.filter(
    (mailbox) =>
      !mailbox.archived &&
      mailbox.connectionStatus === "connected" &&
      mailbox.provider !== "api" &&
      mailbox.grantRole !== "reader"
  );
  const newComposeMailboxId =
    writableMailboxes.find((mailbox) => mailbox.id === selectedMailboxId)?.id ??
    writableMailboxes[0]?.id ??
    null;
  useEffect(() => {
    if (
      !isWorkspaceReady ||
      openConsole ||
      startupViewAppliedRef.current ||
      startupSearch === null
    ) {
      return;
    }
    const { mailbox, workspace: startupWorkspace } = startupSearch;
    if (selectedMailboxId === null && startupWorkspace !== "calendar") {
      return;
    }
    startupViewAppliedRef.current = true;
    const opensComposer = mailbox === "compose" && newComposeMailboxId !== null;
    const startupView =
      startupWorkspace === "calendar" || opensComposer ? "inbox" : view;
    const startupMailboxId =
      startupView === "all-inboxes" && selectedMailboxProvider === "api"
        ? firstInboxMailboxId
        : selectedMailboxId;
    let folder = mailbox;
    if (
      (mailbox === "compose" && !opensComposer) ||
      (mailbox === "important" && !importantMailEnabled)
    ) {
      folder = "inbox";
    }
    if (
      startupWorkspace !== "calendar" &&
      folder !== "compose" &&
      startupView !== "all-inboxes" &&
      !isMailboxSupportedByProvider(selectedMailboxProvider, folder)
    ) {
      folder = "sent";
    }

    void (async () => {
      try {
        await setMailboxSearch({
          mailbox: folder,
          mailboxId: opensComposer ? newComposeMailboxId : startupMailboxId,
          view: startupView,
          workspace: startupWorkspace,
        });
      } catch (error) {
        toastError(error, {
          boundary: "default-view",
          fallback: "Could not open your default view. Please try again.",
        });
      }
    })();
  }, [
    firstInboxMailboxId,
    importantMailEnabled,
    isWorkspaceReady,
    newComposeMailboxId,
    openConsole,
    selectedMailboxId,
    selectedMailboxProvider,
    setMailboxSearch,
    startupSearch,
    view,
  ]);
  const canComposeNew =
    view === "all-inboxes"
      ? writableMailboxes.length > 0
      : newComposeMailboxId !== null &&
        newComposeMailboxId === selectedMailboxId;
  const composeWorkspace = useMailboxWorkspaceCompose({
    canComposeNew,
    isComposeMailbox,
    newComposeMailboxId,
    selectedMailboxId,
    setMailboxSearch,
    view,
  });
  const chatActions = useChatActions({
    selectedMailboxId,
    setMailboxSearch,
  });
  const workspaceActions = useMailboxWorkspaceActions({
    activeMailbox,
    importantMailEnabled,
    isComposeMailbox,
    isSnippetMailbox,
    mailboxes,
    openComposeWorkspace: composeWorkspace.openComposeWorkspace,
    query,
    queryClient,
    selectedMailboxId,
    selectedMailboxProvider,
    setMailboxSearch,
    view,
  });

  useMailboxWorkspaceRouteEffects({
    activeMailbox: requestedMailbox,
    chatId,
    compose,
    importantMailEnabled,
    isCompletingGmailConnection,
    isComposeMailbox,
    isSandboxMode,
    isSnippetMailbox,
    isStartupRoute,
    isWorkspaceReady: isWorkspaceReady && workspace !== "calendar",
    launchedMailtoRef: composeWorkspace.launchedMailtoRef,
    mailboxId,
    mailboxes,
    mailboxesPending: mailboxesQuery.isPending,
    mailto,
    newComposeMailboxId,
    openComposeWorkspace: composeWorkspace.openComposeWorkspace,
    queryClient,
    selectedMailboxId,
    selectedMailboxProvider,
    setMailboxSearch,
    view,
  });

  useMailActionUndo({
    enabled: isWorkspaceReady && workspace !== "calendar",
    queryClient,
    sessionKey:
      hasAuthorizedSession && !isSandboxMode ? (sessionId ?? null) : null,
  });

  useMailboxWorkspaceHotkeys({
    isWorkspaceReady: isWorkspaceReady && workspace !== "calendar",
    openComposeWorkspace: composeWorkspace.openComposeWorkspace,
    selectMailboxFromHotkey: workspaceActions.selectMailboxFromHotkey,
    selectedMailboxId,
    selectedMailboxProvider,
  });

  useMailboxCommands({
    activeMailbox,
    canCompose: canComposeNew,
    importantMailEnabled,
    isComposeMailbox,
    isMailWorkspace: workspace !== "calendar",
    isSnippetMailbox,
    isWorkspaceReady,
    mailboxes,
    onCompose: workspaceActions.createComposeDraft,
    onManageSnippets: workspaceActions.manageSnippets,
    onOpenCalendar: async () => {
      const calendarUserId =
        sessionUserId ?? user.id ?? user.email ?? "preview";
      void warmCalendarDestination({
        isSandboxMode: previewPersona !== null,
        queryClient,
        userId: calendarUserId,
      });
      await setMailboxSearch(
        {
          mailboxId: selectedMailboxId,
          workspace: "calendar",
        },
        { replace: false }
      );
    },
    onOpenMail: async () => {
      await setMailboxSearch({ workspace: null }, { replace: false });
    },
    onSelectMailbox: workspaceActions.selectMailboxFromHotkey,
    onSelectMailboxId: workspaceActions.selectMailboxId,
    onSelectView: workspaceActions.selectView,
    selectedMailboxId,
    selectedMailboxProvider,
    view,
  });

  const {
    applySearch,
    changeChatId,
    connectGmail,
    createChat,
    createComposeDraft,
    draftChatKey,
    gmailReconnectError,
    isStartingGmailConnection,
    manageSnippets,
    reconnectMailbox,
    reconnectingMailboxId,
    selectChat,
    selectMailbox,
    selectMailboxId,
    selectView,
  } = workspaceActions;
  const { openComposeWorkspace: handleComposeDraftRequested } =
    composeWorkspace;
  if (!hasAuthorizedSession) {
    return null;
  }

  if (linkedMessage && mailboxId && selectedMailboxId === mailboxId) {
    return (
      <MessageLinkRedirect
        mailboxId={mailboxId}
        {...linkedMessage}
        sentOnly={selectedMailboxProvider === "api"}
      />
    );
  }

  if (openConsole) {
    return isWorkspaceReady ? (
      <Navigate replace to="/console" />
    ) : (
      <LoadingPage />
    );
  }
  if (
    isStartupRoute &&
    mailboxesQuery.isPending &&
    !user.defaultWorkspace &&
    isWorkspaceStart(initialSearch)
  ) {
    return <LoadingPage />;
  }

  return (
    <MailboxWorkspaceBody
      accountLabel={user.name?.trim() || user.email?.trim() || undefined}
      userId={sessionUserId ?? user.id ?? user.email ?? "preview"}
      sessionId={sessionId}
      activeMailbox={activeMailbox}
      chatId={chatId ?? null}
      composeSession={composeWorkspace.composeSession}
      isComposeMailbox={isComposeMailbox}
      isConnectingGmail={isStartingGmailConnection}
      isDemoMode={isDemoMode}
      isMailboxesError={isMailboxesError}
      isMailboxesPending={isMailboxesPending}
      isManagedDemoMode={isManagedDemoMode}
      chatHistory={chatHistory}
      draftChatKey={draftChatKey}
      isSnippetMailbox={isSnippetMailbox}
      layoutState={{ isMobileSidebarOpen }}
      mailboxGroups={mailboxGroups}
      onCloseSubview={closeMailSubview}
      onComposeSenderSwitch={async (nextMailboxId) => {
        await composeWorkspace.switchComposeSenderMailbox(nextMailboxId);
        workspaceActions.resetDraftChatKey();
      }}
      onRestoreUndoneSend={composeWorkspace.handleRestoreUndoneSend}
      onConnectGmail={() => {
        void connectGmail();
      }}
      onRetryMailboxes={() => {
        void mailboxesQuery.refetch();
      }}
      onComposeDraftRequested={handleComposeDraftRequested}
      onComposeNewMail={createComposeDraft}
      onManageSnippets={manageSnippets}
      onMobileOpenChange={setIsMobileSidebarOpen}
      onOpenSidebar={() => {
        setIsMobileSidebarOpen(true);
      }}
      onReorderMailboxSwitcher={(order) => {
        updateMailboxSwitcherOrderMutation.mutate(order);
      }}
      onSearch={applySearch}
      onCreateChat={createChat}
      onDeleteChat={chatActions.handleDeleteChat}
      onRenameChat={chatActions.handleRenameChat}
      onReconnectMailbox={(mailbox) => {
        void reconnectMailbox(mailbox);
      }}
      onSelectChat={selectChat}
      onSelectMailbox={selectMailbox}
      onSelectMailboxId={selectMailboxId}
      onSelectView={selectView}
      onChatIdChange={changeChatId}
      query={query}
      reconnectError={gmailReconnectError}
      reconnectingMailboxId={reconnectingMailboxId}
      selectedMailbox={
        mailboxes.find((mailbox) => mailbox.id === selectedMailboxId) ?? null
      }
      selectedMailboxId={selectedMailboxId}
      selectedMailboxProvider={selectedMailboxProvider}
      selectedMailboxNeedsReconnect={selectedMailboxNeedsReconnect}
      selectedView={view}
      pendingMailLink={
        isWorkspaceReady &&
        compose === "mailto" &&
        Boolean(mailto) &&
        newComposeMailboxId === null
      }
    />
  );
};
