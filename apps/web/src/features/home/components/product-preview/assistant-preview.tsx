import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowUp02Icon,
  Attachment01Icon,
  LayoutRightIcon,
  Mail01Icon,
  Mic01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import { getDemoSenderAvatarUrls } from "@quieter/app/lib/demo-mail/fixtures";
import { Button } from "@quieter/ui/button";
import {
  ComposerContextChip,
  PromptComposerFrame,
} from "@quieter/ui/composer-chrome";
import { DropdownMenu, DropdownMenuTrigger } from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { Surface } from "@quieter/ui/surface";
import { Tabs, TabsList, TabsTab } from "@quieter/ui/tabs";
import { Text } from "@quieter/ui/text";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";
import type { ReactNode } from "react";

import { stripeThread } from "./sample-data";

// Previews are inert, so their controls ignore input.
// oxlint-disable-next-line no-empty-function -- Required handlers have nothing to do.
const ignorePreviewInput = () => {};

type PreviewConversation = {
  answer: ReactNode;
  context?: string;
  question: string;
  source?: { date: string; email: string; sender: string; subject: string };
};

export const payoutConversation: PreviewConversation = {
  answer: (
    <p>
      Two transfers failed: $1,240 to Northwind and $380 to Studio Co. Both need
      review before Friday. The retry status is in the attached CSV.
    </p>
  ),
  context: stripeThread.subject,
  question: "Which payouts failed, and do I need to do anything?",
  source: {
    date: "Nov 19",
    email: stripeThread.email,
    sender: stripeThread.sender,
    subject: stripeThread.subject,
  },
};

export const focusConversation: PreviewConversation = {
  answer: (
    <>
      <p>Three conversations look worth your attention:</p>
      <ol>
        <li>
          <strong>April payout reconciliation</strong> from Stripe. Review the
          attached payout report.
        </li>
        <li>
          <strong>Onboarding checklist draft</strong> from Theo. The team is
          waiting for your feedback.
        </li>
        <li>
          <strong>Pilot account research export</strong> from Nova. The latest
          research is ready to review.
        </li>
      </ol>
      <p>
        I would start with the onboarding checklist, then work through the two
        reports.
      </p>
    </>
  ),
  question: "What should I focus on in my inbox today?",
};

const SourceCard = ({
  source,
}: {
  source: NonNullable<PreviewConversation["source"]>;
}) => {
  const avatarUrls = getDemoSenderAvatarUrls(source.email);
  return (
    <Button
      className="w-full max-w-full align-middle"
      size="auto"
      variant="outline"
    >
      <SenderAvatar
        avatarUrlDark={avatarUrls?.dark}
        avatarUrlLight={avatarUrls?.light}
        fallbackLabel={source.sender.charAt(0)}
      />
      <span className="flex min-w-0 flex-col">
        <Text as="span" size="sm" truncate>
          {source.subject}
        </Text>
        <span className="truncate text-caption text-muted-fg">
          {source.sender}, {source.date}
        </span>
      </span>
    </Button>
  );
};

/** Mirrors the assistant sidebar: view tabs, chat tray, transcript, composer. */
export const PreviewAssistant = ({
  conversation,
  showMentionTrigger = true,
}: {
  conversation: PreviewConversation;
  showMentionTrigger?: boolean;
}) => (
  <div className="flex min-h-0 flex-1 flex-col">
    <WorkspaceHeader>
      <div className="flex items-center justify-between gap-2">
        <Tabs value="chat">
          <TabsList aria-label="Assistant view" variant="plain">
            <TabsTab value="chat">Chat</TabsTab>
            <TabsTab value="reminders">Reminders</TabsTab>
          </TabsList>
        </Tabs>
        <Button
          chrome="toolbar"
          className="-me-1.75"
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={LayoutRightIcon} />
        </Button>
      </div>
    </WorkspaceHeader>
    <WorkspaceHeader className="mt-0">
      <div className="flex items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger appearance="row-strong" chrome="toolbar">
            <span className="max-w-40 truncate">New chat</span>
            <Icon icon={ArrowDown01Icon} size={14} tone="muted" />
          </DropdownMenuTrigger>
        </DropdownMenu>
        <Button chrome="toolbar" size="icon-sm" variant="ghost">
          <Icon icon={Add01Icon} />
        </Button>
      </div>
    </WorkspaceHeader>
    <div className="flex min-h-0 w-full flex-1 flex-col gap-4 overflow-hidden px-4 pt-2 pb-4">
      <div className="flex items-center justify-end">
        <Surface
          chrome="bubble"
          className="max-w-56"
          padding="snug"
          variant="section"
        >
          <Text className="wrap-anywhere whitespace-pre-wrap">
            {conversation.question}
          </Text>
        </Surface>
      </div>
      <article className="w-full min-w-0 space-y-3 text-body text-fg">
        <div className="typeset typeset-body">{conversation.answer}</div>
        {conversation.source === undefined ? null : (
          <SourceCard source={conversation.source} />
        )}
      </article>
    </div>
    <div className="mt-auto w-full shrink-0 p-2">
      <PromptComposerFrame>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Button className="-ms-2.25" size="compact" variant="ghost">
            <Icon icon={Attachment01Icon} />
            Attach mail
          </Button>
          {conversation.context === undefined ? null : (
            <ComposerContextChip
              icon={<Icon icon={Mail01Icon} size={12} />}
              label={conversation.context}
              onRemove={ignorePreviewInput}
            />
          )}
        </div>
        <p className="min-h-16 py-2 text-body-sm text-muted-fg">
          Ask about your mail…
        </p>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Button className="-ms-1.25 max-w-full" size="sm" variant="ghost">
              <Icon icon={SparklesIcon} />
              <span className="truncate">Auto</span>
              <Icon icon={ArrowDown01Icon} />
            </Button>
            {showMentionTrigger ? (
              <DropdownMenu>
                <DropdownMenuTrigger appearance="icon-transparent">
                  @
                </DropdownMenuTrigger>
              </DropdownMenu>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button size="icon-sm" variant="ghost">
              <Icon icon={Mic01Icon} />
            </Button>
            <Button disabled size="icon-sm">
              <Icon icon={ArrowUp02Icon} />
            </Button>
          </div>
        </div>
      </PromptComposerFrame>
    </div>
  </div>
);
