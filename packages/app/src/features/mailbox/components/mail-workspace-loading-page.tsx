import { LoadingSpinner } from "@quieter/app/components/loading-spinner";
import { Skeleton } from "@quieter/ui/skeleton";
import {
  WorkspaceHeader,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import { WorkspaceSidebarFrame } from "@quieter/ui/workspace-sidebar";

export const MailSidebarNavigationSkeleton = () => (
  <>
    <div aria-hidden className="mt-3 p-1">
      <Skeleton className="h-8 w-full" />
    </div>
    <div aria-hidden className="mt-2 min-h-0 flex-1 overflow-hidden p-1">
      <div className="mb-2 flex h-7 items-center px-3">
        <Skeleton className="h-2.5 w-18" />
      </div>
      <div className="mt-2 mb-1 flex h-lh items-center px-3 text-caption">
        <Skeleton className="h-2.5 w-9" />
      </div>
      {[
        "important",
        "inbox",
        "done",
        "later",
        "unread",
        "sent",
        "drafts",
        "trash",
        "spam",
      ].map((folder) => (
        <div className="flex h-7.5 items-center gap-3 px-3" key={folder}>
          <Skeleton className="size-4" />
          <Skeleton className="h-2.5 w-16" />
        </div>
      ))}
    </div>
  </>
);

export const MailWorkspaceLoadingPage = () => (
  <div className="pt-safe pr-safe pb-safe pl-safe flex h-dvh min-h-0 overflow-hidden lg:p-0">
    <WorkspaceSidebarFrame aria-hidden inert>
      <div className="flex min-h-0 flex-1 flex-col px-4 py-6">
        <div className="mx-1 grid gap-1 rounded-md border border-transparent bg-section px-3 py-2 text-caption">
          <div className="flex h-5 items-center">
            <Skeleton className="h-2.5 w-28" />
          </div>
          <div className="flex h-lh items-center">
            <Skeleton className="h-2 w-39" />
          </div>
        </div>
        <MailSidebarNavigationSkeleton />
        <div className="p-1">
          <Skeleton className="h-7 w-22" />
        </div>
      </div>
    </WorkspaceSidebarFrame>
    <main className="relative min-w-0 flex-1">
      <WorkspaceSection>
        <WorkspaceHeader>
          <div aria-hidden className="flex items-center gap-2">
            <Skeleton className="size-8 shrink-0 lg:hidden" />
            <Skeleton className="h-8 w-full" />
          </div>
        </WorkspaceHeader>
        <div className="grid flex-1 place-items-center">
          <output aria-label="Loading mail">
            <LoadingSpinner />
          </output>
        </div>
      </WorkspaceSection>
    </main>
  </div>
);
