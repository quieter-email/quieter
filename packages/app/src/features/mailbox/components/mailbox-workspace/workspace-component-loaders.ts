import { useEffect, useState } from "react";

export type WorkspaceModuleResource<Module> = (() => Promise<Module>) & {
  getModule: () => Module | undefined;
};

// Keep module loading in state so Suspense cannot postpone a ready workspace.
export const useWorkspaceModule = <Module>(
  resource: WorkspaceModuleResource<Module>
) => {
  const [loadState, setLoadState] = useState<
    { module: Module } | { error: unknown } | null
  >(() => {
    const module = resource.getModule();
    return module === undefined ? null : { module };
  });

  useEffect((): (() => void) | undefined => {
    if (loadState !== null) {
      return undefined;
    }
    let active = true;
    const load = async () => {
      try {
        const module = await resource();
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
  });
};

export const loadComposeWorkspace = createPreloadableWorkspaceLoader(
  async () => {
    const { ComposeWorkspace: Component, ComposeSurface } =
      await import("@quieter/app/features/compose/components/compose-workspace");
    return { ComposeSurface, default: Component };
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

export const loadMailActionsWorkspace = createPreloadableWorkspaceLoader(
  async () => {
    const { MailActionsWorkspace: Component } =
      await import("@quieter/app/features/mail-actions/components/mail-actions-workspace");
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

export const loadTodayAgenda = createPreloadableWorkspaceLoader(async () => {
  const { TodayAgenda: Component } =
    await import("../../../agenda/today-agenda");
  return { default: Component };
});
