import {
  ArrowUp01Icon,
  Cancel01Icon,
  LayoutRightIcon,
  Refresh01Icon,
  Search01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { getDemoSenderAvatarUrls } from "@quieter/app/lib/demo-mail/fixtures";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Kbd } from "@quieter/ui/kbd";
import {
  MailListRowDetails,
  MailListRowMetadata,
  mailListRowFrameVariants,
  mailListRowParts,
  mailListRowSelectionCellVariants,
} from "@quieter/ui/mail-list-row";
import { Pill } from "@quieter/ui/pill";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";

import { previewLabelTones } from "./sample-data";
import type { PreviewThread } from "./sample-data";

/** Mirrors the stacked `MessageRow` composition with static sample data. */
const PreviewMailRow = ({
  active = false,
  thread,
}: {
  active?: boolean;
  thread: PreviewThread;
}) => {
  const avatarUrls = getDemoSenderAvatarUrls(thread.email);
  return (
    <li className="relative">
      <div
        className={mailListRowFrameVariants({
          accent: thread.important ? "yellow" : undefined,
          layout: "stacked",
        })}
      >
        <span
          aria-hidden
          className={cn(mailListRowParts.listOverlay, {
            "opacity-0": !active,
            "opacity-100": active,
          })}
        />
        {thread.unread ? (
          <span aria-hidden className={mailListRowParts.unreadIndicator} />
        ) : null}
        <div
          className={mailListRowSelectionCellVariants({ layout: "stacked" })}
        >
          <span
            className={cn(
              mailListRowParts.selectionButton,
              "flex items-center justify-center"
            )}
          >
            <SenderAvatar
              avatarUrlDark={avatarUrls?.dark}
              avatarUrlLight={avatarUrls?.light}
              fallbackLabel={thread.sender.charAt(0)}
              size="xs"
            />
          </span>
        </div>
        <div className="relative flex h-full min-w-0 flex-1">
          <MailListRowDetails
            active={active}
            inset="balanced"
            layout="stacked"
            metadata={
              <MailListRowMetadata
                attachmentCount={thread.attachmentCount}
                messageCount={thread.messageCount}
              />
            }
            sender={thread.sender}
            senderEmail={thread.email}
            subject={thread.subject}
            subjectTrailing={
              thread.label === null ? null : (
                <Pill size="xs" tone={previewLabelTones[thread.label]}>
                  {thread.label}
                </Pill>
              )
            }
            timestamp={thread.date}
            unread={thread.unread}
          />
        </div>
      </div>
    </li>
  );
};

/** Mirrors the message list search header, including its toolbar actions. */
export const PreviewSearchTray = ({
  query,
  sidebarTrigger = false,
}: {
  query?: string;
  sidebarTrigger?: boolean;
}) => (
  <WorkspaceHeader>
    <div className="flex h-8 min-w-0 items-stretch gap-2">
      <div className="flex min-h-8 min-w-0 flex-1 items-center gap-1 rounded-xl border border-transparent bg-control p-0.5">
        <span
          className={cn("min-w-0 flex-1 truncate pl-2 text-body-sm", {
            "text-fg": query !== undefined,
            "text-muted-fg": query === undefined,
          })}
        >
          {query ?? "Search"}
        </span>
        {query === undefined ? (
          <Kbd className="me-1 hidden @sm:inline-flex" variant="hint">
            Ctrl+K
          </Kbd>
        ) : (
          <>
            <Button size="icon-xs" variant="ghost">
              <Icon icon={SparklesIcon} />
            </Button>
            <Button size="icon-xs" variant="ghost">
              <Icon icon={Cancel01Icon} />
            </Button>
          </>
        )}
        <Button size="icon-xs" variant="ghost">
          <Icon icon={Search01Icon} />
        </Button>
      </div>
      <Button size="icon" variant="toolbar">
        <Icon icon={Refresh01Icon} />
      </Button>
      <Button size="icon" variant="toolbar">
        <Icon icon={ArrowUp01Icon} />
      </Button>
      {sidebarTrigger ? (
        <Button size="icon" variant="toolbar">
          <Icon icon={LayoutRightIcon} />
        </Button>
      ) : null}
    </div>
  </WorkspaceHeader>
);

export const PreviewMailList = ({
  activeId,
  threads,
}: {
  activeId?: string;
  threads: readonly PreviewThread[];
}) => (
  <ul className="@container flex min-h-0 flex-col gap-2 pt-1">
    {threads.map((thread) => (
      <PreviewMailRow
        active={thread.id === activeId}
        key={thread.id}
        thread={thread}
      />
    ))}
  </ul>
);
