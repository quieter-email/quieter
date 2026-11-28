import { cn } from "@quieter/ui/cn";
import { workspaceGutterClassName } from "@quieter/ui/workspace-section";

// Lives here rather than in combined-mail-panels so the single-inbox path stays out of that chunk.
export const messagePanelsClassName = cn(
  workspaceGutterClassName,
  "absolute inset-0 flex min-h-0 min-w-0 flex-col overflow-hidden lg:grid lg:grid-cols-[minmax(20rem,max(34%,405px))_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:pl-(--workspace-gutter)"
);

const createPreloadableWorkspaceLoader = <Module>(
  load: () => Promise<Module>
) => {
  // oxlint-disable-next-line typescript/promise-function-async -- Return the observed promise itself, without creating another async promise.
  const loadWorkspace = () => {
    const loading = load();
    // Intent preloads may ignore this promise; mounted consumers still receive its rejection.
    void Promise.allSettled([loading]);
    return loading;
  };
  return loadWorkspace;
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
    const { CalendarWorkspace: Component, prefetchCalendarWorkspace } =
      await import("@quieter/app/features/calendar/components/calendar-workspace");
    return { default: Component, prefetchCalendarWorkspace };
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
  const { MailboxChat: Component } = await import("./combined-mail-panels");
  return { default: Component };
});

export const loadAssistantSidebar = createPreloadableWorkspaceLoader(
  async () => {
    const { AssistantSidebar: Component } =
      await import("@quieter/app/features/chat/components/assistant-sidebar");
    return { default: Component };
  }
);
