import type { mailboxSearchSchema } from "@quieter/app/route-search";

const createPreloadableWorkspaceLoader = <Module>(
  load: () => Promise<Module>
) => {
  let module: Module | undefined;
  let pending: Promise<Module> | undefined;
  const importModule = async () => {
    try {
      module = await load();
      return module;
    } catch (error) {
      pending = undefined;
      throw error;
    }
  };
  // oxlint-disable-next-line typescript/promise-function-async -- Return the observed promise itself, without creating another async promise.
  const loadWorkspace = () => {
    if (pending === undefined) {
      pending = importModule();
      // Intent preloads may ignore this promise; mounted consumers still receive its rejection.
      void Promise.allSettled([pending]);
    }
    return pending;
  };
  return Object.assign(loadWorkspace, {
    getModule: () => module,
    async preload() {
      await loadWorkspace();
    },
  });
};

export const loadComposeWorkspace = createPreloadableWorkspaceLoader(
  async () => {
    const { ComposeWorkspace: Component } =
      await import("@quieter/app/features/compose/components/compose-workspace");
    return { default: Component };
  }
);

export const loadSnippetWorkspace = createPreloadableWorkspaceLoader(
  async () => {
    const { SnippetWorkspace: Component } =
      await import("@quieter/app/features/compose/components/snippet-workspace");
    return { default: Component };
  }
);

export const loadCalendarWorkspace = createPreloadableWorkspaceLoader(
  async () => {
    const { CalendarWorkspace: Component } =
      await import("@quieter/app/features/calendar/components/calendar-workspace");
    return { default: Component };
  }
);

export const loadLabelsWorkspacePanel = createPreloadableWorkspaceLoader(
  async () => {
    const { LabelsWorkspacePanel: Component } =
      await import("@quieter/app/features/message-labels/components/labels-workspace-panel");
    return { default: Component };
  }
);

export const loadMailboxOrganizer = createPreloadableWorkspaceLoader(
  async () => {
    const { MailboxOrganizer: Component } =
      await import("@quieter/app/features/navigation/components/mailbox-organizer");
    return { default: Component };
  }
);

export const loadCombinedMailPanels = createPreloadableWorkspaceLoader(
  async () => {
    const { CombinedMailPanels: Component } =
      await import("./combined-mail-panels");
    return { default: Component };
  }
);

export const loadMailboxChat = createPreloadableWorkspaceLoader(async () => {
  const { MailboxChat: Component } = await import("./mailbox-chat");
  return { default: Component };
});

export const loadAssistantSidebar = createPreloadableWorkspaceLoader(
  async () => {
    const { AssistantSidebar: Component } =
      await import("@quieter/app/features/chat/components/assistant-sidebar");
    return { default: Component };
  }
);

const workspaceLoaders = {
  "all-inboxes": loadCombinedMailPanels,
  calendar: loadCalendarWorkspace,
  compose: loadComposeWorkspace,
  labels: loadLabelsWorkspacePanel,
  rules: loadMailboxOrganizer,
  snippets: loadSnippetWorkspace,
};

export const preloadMailboxNavigation = ({
  cause,
  search,
}: {
  cause: "enter" | "stay" | "preload";
  search: Pick<
    ReturnType<typeof mailboxSearchSchema.parse>,
    "mailbox" | "view" | "workspace"
  >;
}): Promise<void> | undefined => {
  if (cause !== "stay" || typeof window === "undefined") {
    return undefined;
  }
  const { mailbox, view, workspace } = search;
  const destination =
    workspace ??
    (mailbox === "compose" || mailbox === "snippets" ? mailbox : view);
  if (destination === undefined || destination === "inbox") {
    return undefined;
  }
  const load = workspaceLoaders[destination];
  return load.getModule() === undefined ? load.preload() : undefined;
};
