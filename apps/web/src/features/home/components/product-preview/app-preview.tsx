import {
  ArrowRightDoubleIcon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Delete01Icon,
  Delete02Icon,
  Edit01Icon,
  File02Icon,
  Flag01Icon,
  HelpCircleIcon,
  InboxIcon,
  InformationCircleIcon,
  Mail01Icon,
  MailReply02Icon,
  MailSend02Icon,
  MoreVerticalIcon,
  NoteIcon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import {
  SidebarActiveSurface,
  sidebarNavButtonVariants,
} from "@quieter/app/features/navigation/components/sidebar-surfaces";
import { getDemoSenderAvatarUrls } from "@quieter/app/lib/demo-mail/fixtures";
import { Button } from "@quieter/ui/button";
import { ColorSwatch } from "@quieter/ui/color-swatch";
import { ComposerActionBar } from "@quieter/ui/composer-chrome";
import { Icon } from "@quieter/ui/icon";
import { Kbd } from "@quieter/ui/kbd";
import { Pill } from "@quieter/ui/pill";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";
import type { ReactNode } from "react";

import { PreviewAssistant, payoutConversation } from "./assistant-preview";
import { PreviewMailList, PreviewSearchTray } from "./inbox-preview";
import { previewLabelTones, previewThreads, stripeThread } from "./sample-data";

const SidebarItem = ({
  active = false,
  children,
  hint,
  icon,
}: {
  active?: boolean;
  children: ReactNode;
  hint?: string;
  icon: ReactNode;
}) => (
  <div className="group relative flex w-full items-center rounded-md py-px">
    {active ? <SidebarActiveSurface /> : null}
    <Button
      aria-current={active ? "page" : undefined}
      // oxlint-disable-next-line shadcn/require-static-classes -- Mirrors the sidebar nav item recipe.
      className={sidebarNavButtonVariants()}
      size="sm"
      variant="ghost"
    >
      {icon}
      <span className="truncate">{children}</span>
      {hint === undefined ? null : (
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <Kbd variant="hint">{hint}</Kbd>
        </span>
      )}
    </Button>
  </div>
);

const mailItems = [
  { hint: "G → M", icon: Flag01Icon, label: "Important" },
  { hint: "G → I", icon: InboxIcon, label: "Inbox" },
  { hint: "G → E", icon: CheckmarkCircle02Icon, label: "Done" },
  { hint: "G → U", icon: Mail01Icon, label: "Unread" },
  { hint: "G → T", icon: MailSend02Icon, label: "Sent" },
  { hint: "G → C", icon: Clock01Icon, label: "Scheduled" },
  { hint: "G → D", icon: Edit01Icon, label: "Drafts" },
  { hint: "G → R", icon: Delete01Icon, label: "Trash" },
  { hint: "G → S", icon: Delete02Icon, label: "Spam" },
] satisfies { hint: string; icon: IconSvgElement; label: string }[];

const PreviewSidebar = () => (
  <aside className="flex h-full w-64 shrink-0 flex-col px-4 py-6">
    <div className="px-1">
      <div className="rounded-md px-3 py-2">
        <p className="truncate text-body-sm/5 font-medium text-fg">
          Demo Mailbox
        </p>
        <p className="mt-1 truncate text-caption text-muted-fg">
          inbox@quieter.com / Demo
        </p>
      </div>
    </div>
    <div className="mt-3 p-1">
      {/* oxlint-disable-next-line shadcn/no-restyle -- Mirrors the full-width, left-aligned compose action. */}
      <Button className="w-full justify-start px-4">
        <Icon icon={Edit01Icon} />
        Compose
        <Kbd className="ml-auto" variant="hint">
          C
        </Kbd>
      </Button>
    </div>
    <div className="mt-2 min-h-0 flex-1 p-1">
      <SidebarItem icon={<Icon icon={Calendar03Icon} tone="default" />}>
        Calendar
      </SidebarItem>
      <p className="mt-4 mb-1 px-3 text-caption font-medium text-muted-fg">
        Mail
      </p>
      {mailItems.map((item) => (
        <SidebarItem
          active={item.label === "Inbox"}
          hint={item.hint}
          icon={<Icon icon={item.icon} tone="default" />}
          key={item.label}
        >
          {item.label}
        </SidebarItem>
      ))}
      <p className="mt-4 mb-1 px-3 text-caption font-medium text-muted-fg">
        Tools
      </p>
      <SidebarItem icon={<Icon icon={NoteIcon} tone="default" />}>
        Snippets
      </SidebarItem>
      <div className="mt-4 mb-1 flex items-center justify-between px-3">
        <p className="text-caption font-medium text-muted-fg">Labels</p>
        <Button className="-me-1.25" size="icon-xs" variant="ghost">
          <Icon icon={MoreVerticalIcon} size={14} />
        </Button>
      </div>
      {(["Clients", "Finance", "Product"] as const).map((label) => (
        <SidebarItem
          icon={
            <span className="flex size-3.5 shrink-0 items-center justify-center">
              <ColorSwatch
                color={`var(--q-${previewLabelTones[label]})`}
                shape="circle"
              />
            </span>
          }
          key={label}
        >
          {label}
        </SidebarItem>
      ))}
    </div>
    <div className="mt-auto flex items-center gap-1 p-1">
      <div className="min-w-0 flex-1">
        <SidebarItem icon={<Icon icon={Settings01Icon} tone="default" />}>
          Settings
        </SidebarItem>
      </div>
      <Button size="icon-sm" variant="ghost">
        <Icon icon={HelpCircleIcon} />
      </Button>
    </div>
  </aside>
);

const PreviewMessageView = () => {
  const avatarUrls = getDemoSenderAvatarUrls(stripeThread.email);
  return (
    <article className="@container flex min-h-0 w-full flex-1 flex-col">
      <WorkspaceHeader>
        <div className="flex min-w-0 items-center gap-3">
          <Text
            as="h3"
            className="min-w-0 flex-1"
            size="sm"
            truncate
            weight="medium"
          >
            {stripeThread.subject}
          </Text>
          <Pill tone={previewLabelTones.Finance}>Finance</Pill>
          <div className="-me-1.75 flex shrink-0 items-center gap-1">
            <Button size="icon-sm" variant="ghost">
              <Icon icon={Clock01Icon} />
            </Button>
            <Button size="icon-sm" variant="ghost">
              <Icon icon={CheckmarkCircle02Icon} />
            </Button>
            <Button size="icon-sm" variant="ghost">
              <Icon icon={Flag01Icon} />
            </Button>
            <Button size="icon-sm" variant="ghost">
              <Icon icon={MoreVerticalIcon} />
            </Button>
          </div>
        </div>
        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-1">
          <Button
            className="max-w-full min-w-0"
            size="compact"
            variant="secondary"
          >
            <span className="flex size-5 shrink-0 items-center justify-center text-muted-fg">
              <Icon icon={File02Icon} size={14} />
            </span>
            <span className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
              <span className="truncate font-medium">april-payouts.csv</span>
              <span className="shrink-0 whitespace-nowrap text-muted-fg tabular-nums">
                180 KB
              </span>
            </span>
          </Button>
        </div>
      </WorkspaceHeader>
      <div className="min-h-0 flex-1 overflow-hidden">
        <section>
          <div className="flex items-start gap-4 p-4">
            <div className="mt-0.5 shrink-0">
              <SenderAvatar
                avatarUrlDark={avatarUrls?.dark}
                avatarUrlLight={avatarUrls?.light}
                fallbackLabel="S"
                size="sm"
              />
            </div>
            <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
              <div className="w-full min-w-0 flex-1">
                <div className="flex w-full min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full bg-primary"
                  />
                  <span className="truncate text-body-lg font-medium text-fg">
                    Stripe
                  </span>
                  <span className="truncate text-caption text-muted-fg @sm:text-body">
                    notifications@stripe.com
                  </span>
                  <span className="shrink-0 basis-full text-caption whitespace-nowrap text-muted-fg @sm:basis-auto @sm:text-body">
                    November 19, 2026 at 12:24 AM
                  </span>
                </div>
                <div className="mt-1 flex min-w-0 items-start gap-2 text-caption @sm:text-body">
                  <span className="shrink-0 text-muted-fg">To</span>
                  <span className="min-w-0 text-fg">inbox@quieter.com</span>
                </div>
              </div>
              <Button className="-me-1.75" size="icon-sm" variant="ghost">
                <Icon icon={InformationCircleIcon} />
              </Button>
            </div>
          </div>
          <div className="px-4 pb-4">
            <div className="space-y-5 py-4 text-body text-fg">
              <p>Your April payout reconciliation is ready.</p>
              <p>
                There are two failed transfers that need review before the end
                of the week. The CSV includes the payout IDs, transfer amounts,
                and current retry status.
              </p>
            </div>
          </div>
        </section>
        <div className="p-4">
          <ComposerActionBar>
            <Button className="min-w-44 flex-1" size="auto" variant="ghost">
              <Icon icon={MailReply02Icon} />
              <Text
                as="span"
                className="min-w-0"
                size="sm"
                tone="muted"
                truncate
              >
                Reply to Stripe
              </Text>
              <Kbd className="ml-2 hidden @sm:inline-flex" variant="hint">
                R
              </Kbd>
            </Button>
            <Button size="sm" variant="ghost">
              <Icon icon={ArrowRightDoubleIcon} />
              <span className="hidden items-center @sm:inline-flex">
                Forward
                <Kbd className="ml-4" variant="hint">
                  F
                </Kbd>
              </span>
            </Button>
          </ComposerActionBar>
        </div>
      </div>
    </article>
  );
};

/** The list panel on its own, as the mobile hero shows it. */
export const InboxPanelPreview = () => (
  <Surface
    className="@container flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
    padding="none"
    variant="panel"
  >
    <PreviewSearchTray />
    <PreviewMailList threads={previewThreads} />
  </Surface>
);

/** The mail workspace at the app's 1440 by 900 desktop size. */
export const AppPreview = () => (
  <div className="flex h-225 w-360 bg-canvas text-fg">
    <PreviewSidebar />
    <div className="grid min-w-0 flex-1 grid-cols-[397fr_389fr_366fr] gap-2 p-2">
      <Surface
        className="@container flex min-h-0 min-w-0 flex-col overflow-hidden"
        padding="none"
        variant="panel"
      >
        <PreviewSearchTray />
        <PreviewMailList activeId={stripeThread.id} threads={previewThreads} />
      </Surface>
      <Surface
        className="flex min-h-0 min-w-0 flex-col overflow-hidden"
        padding="none"
        variant="panel"
      >
        <PreviewMessageView />
      </Surface>
      <Surface
        className="flex min-h-0 min-w-0 flex-col overflow-hidden"
        padding="none"
        variant="panel"
      >
        <PreviewAssistant conversation={payoutConversation} />
      </Surface>
    </div>
  </div>
);
