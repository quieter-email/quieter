"use client";

import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Clock01Icon,
  FilterHorizontalIcon,
  Mail01Icon,
  Refresh01Icon,
  Search01Icon,
  SidebarRightIcon,
} from "@hugeicons/core-free-icons";
import { EmptyMessageState } from "@quieter/app/components/empty-message-state";
import { LoadingState } from "@quieter/app/components/loading-page";
import {
  ACCEPTED_DELIVERY_LABEL,
  DELIVERY_PILL_TONES,
  getAggregateDeliveryStatus,
  getAggregateDeliveryStatusFromStatuses,
  getDeliveryActionGuidance,
  getDeliveryStatusLabel,
  getDeliveryStatusTone,
  hasDeliveryDiagnostics,
} from "@quieter/app/features/message-delivery/domain/delivery-status";
import type {
  MessageDeliveryEvent,
  MessageDeliveryResult,
  MessageDeliveryStatus,
} from "@quieter/app/features/message-delivery/domain/delivery-status";
import {
  getMessageDeliveryOptions,
  getMessageListDeliveryOptions,
} from "@quieter/app/features/message-delivery/domain/message-delivery-query";
import { MessageBody } from "@quieter/app/features/message-thread/components/message-body";
import { SettingsErrorState } from "@quieter/app/features/settings/components/settings-layout";
import {
  formatMessageDate,
  formatMessageListDate,
} from "@quieter/app/lib/gmail/message-utils";
import type { MessageListItem } from "@quieter/app/lib/mail";
import { messagesQueryOptions } from "@quieter/app/lib/mail/inbox-query/index";
import {
  getMessageSortTimestamp,
  getOrganizationApiMailboxId,
} from "@quieter/mail/messages";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { useDateTimePreferences } from "@quieter/ui/date-time-preferences";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { Pill } from "@quieter/ui/pill";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import {
  WorkspaceHeader,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useRef, useState } from "react";

const consoleStatusLabel = (
  status: MessageDeliveryEvent["eventType"] | null
) => {
  if (status === null) {
    return ACCEPTED_DELIVERY_LABEL;
  }
  if (status === "bounced") {
    return "Bounced";
  }
  if (status === "sent") {
    return "Sent";
  }
  return getDeliveryStatusLabel(status);
};

const DeliveryPill = ({ status }: { status: MessageDeliveryStatus | null }) => (
  <Pill size="xs" tone={DELIVERY_PILL_TONES[getDeliveryStatusTone(status)]}>
    <span aria-hidden className="size-1.5 rounded-full bg-current" />
    {consoleStatusLabel(status)}
  </Pill>
);

const DeliveryTimeline = ({
  delivery,
  message,
}: {
  delivery: MessageDeliveryResult;
  message: MessageListItem;
}) => {
  const { timeFormat } = useDateTimePreferences();
  const events = delivery.events.toSorted(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()
  );
  const accepted = new Date(getMessageSortTimestamp(message));
  const formatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: events.some(
      (event) => event.occurredAt.toDateString() !== accepted.toDateString()
    )
      ? "medium"
      : undefined,
    hour12: timeFormat === "12h",
    timeStyle: "medium",
  });
  const timeline: { at: Date; event: MessageDeliveryEvent | null }[] = [
    { at: accepted, event: null },
    ...events.map((event) => ({ at: event.occurredAt, event })),
  ];

  return (
    <section className="space-y-4">
      <Text as="h3" size="lg" weight="medium">
        Timeline
      </Text>
      <ol>
        {timeline.map(({ at, event }, index) => {
          const status = event?.eventType;
          const tone =
            status === undefined ||
            status === "opened" ||
            status === "unsubscribed"
              ? "neutral"
              : getDeliveryStatusTone(status);
          return (
            <li
              className="flex items-start gap-3"
              key={
                event === null
                  ? "accepted"
                  : JSON.stringify([
                      event.recipient,
                      status,
                      at,
                      event.diagnosticCode,
                    ])
              }
            >
              <div
                aria-hidden
                className="flex w-4 shrink-0 flex-col items-center gap-1 pt-1.5"
              >
                <span
                  className={cn("size-2 rounded-full", {
                    "bg-destructive": tone === "danger",
                    "bg-muted-fg":
                      tone === "neutral" && event !== null && status !== "sent",
                    "bg-success":
                      tone === "positive" ||
                      event === null ||
                      status === "sent",
                    "bg-warning": tone === "warning",
                  })}
                />
                {index < timeline.length - 1 ? (
                  <span className="h-6 w-px bg-border-strong" />
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <Text>{consoleStatusLabel(status ?? null)}</Text>
                {delivery.recipients.length > 1 && event ? (
                  <Text className="wrap-anywhere" size="caption" tone="muted">
                    {event.recipient}
                  </Text>
                ) : null}
              </div>
              <Text size="caption" tone="muted">
                {formatter.format(at)}
              </Text>
            </li>
          );
        })}
      </ol>
      {delivery.recipients.map(({ recipient, status }) => {
        const guidance = getDeliveryActionGuidance(status);
        const diagnostic = events.findLast(
          (event) =>
            event.recipient === recipient &&
            event.eventType === status &&
            hasDeliveryDiagnostics(event)
        );
        if (!guidance && !diagnostic) {
          return null;
        }
        return (
          <Surface key={recipient}>
            <div className="space-y-2">
              <Text className="wrap-anywhere" weight="medium">
                {recipient}
              </Text>
              {guidance ? <Text tone="muted">{guidance}</Text> : null}
              {diagnostic ? (
                <Text
                  className="wrap-anywhere"
                  family="mono"
                  size="caption"
                  tone="muted"
                >
                  {[
                    diagnostic.providerStatus,
                    diagnostic.reason,
                    diagnostic.diagnosticCode,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                </Text>
              ) : null}
            </div>
          </Surface>
        );
      })}
    </section>
  );
};

const EmailDetail = ({
  mailboxId,
  message,
  onClose,
}: {
  mailboxId: string;
  message: MessageListItem;
  onClose: () => void;
}) => {
  const [showBody, setShowBody] = useState(false);
  const { timeFormat } = useDateTimePreferences();
  const delivery = useQuery(getMessageDeliveryOptions(mailboxId, message.id));
  const fields = [
    ["From", message.from],
    ["To", message.to],
    ["Cc", message.cc],
    ["Bcc", message.bcc],
    ["Message ID", delivery.data?.messageId],
  ];

  return (
    <>
      <WorkspaceHeader>
        <div className="flex items-center gap-3">
          <div className="flex lg:order-last lg:ml-auto">
            <IconButtonTooltip label="Back to emails">
              <Button
                aria-label="Back to emails"
                // oxlint-disable-next-line jsx-a11y/no-autofocus -- Opening a delivery moves focus into the detail pane.
                autoFocus
                chrome="toolbar"
                onClick={onClose}
                size="icon-sm"
                variant="ghost"
              >
                <Icon className="lg:hidden" icon={ArrowLeft01Icon} />
                <Icon className="max-lg:hidden" icon={SidebarRightIcon} />
              </Button>
            </IconButtonTooltip>
          </div>
          <Icon icon={Clock01Icon} size={16} tone="muted" />
          <Text tone="muted">Delivery details</Text>
        </div>
      </WorkspaceHeader>
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-5 py-5 @lg:px-10 @2xl:px-14 @2xl:py-9">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <Text
                as="h2"
                className="wrap-anywhere"
                size="title"
                weight="medium"
              >
                {message.subject || "(No subject)"}
              </Text>
              {delivery.data ? (
                <DeliveryPill
                  status={getAggregateDeliveryStatus(delivery.data.recipients)}
                />
              ) : null}
            </div>
            <Text tone="muted">
              {formatMessageDate(message, "full", timeFormat)}
            </Text>
          </div>
          <dl className="space-y-2.5">
            {fields.map(([name, value]) =>
              value ? (
                <div className="flex gap-4" key={name}>
                  <dt className="w-22 shrink-0">
                    <Text tone="muted">{name}</Text>
                  </dt>
                  <dd className="min-w-0">
                    <Text
                      className="wrap-anywhere"
                      family={name === "Message ID" ? "mono" : "sans"}
                    >
                      {value}
                    </Text>
                  </dd>
                </div>
              ) : null
            )}
          </dl>
          {delivery.isPending ? (
            <LoadingState label="Loading delivery history" />
          ) : null}
          {delivery.isError ? (
            <SettingsErrorState
              message="Could not load delivery history."
              onRetry={() => void delivery.refetch()}
            />
          ) : null}
          {delivery.data === null ? (
            <Text tone="muted">Delivery history is unavailable.</Text>
          ) : null}
          {delivery.data ? (
            <DeliveryTimeline delivery={delivery.data} message={message} />
          ) : null}
          <div>
            <Button
              aria-expanded={showBody}
              onClick={() => {
                setShowBody(!showBody);
              }}
              size="sm"
              variant="ghost"
            >
              <Icon icon={Mail01Icon} />
              {showBody ? "Hide email" : "View email"}
              <Icon icon={showBody ? ArrowDown01Icon : ArrowRight01Icon} />
            </Button>
          </div>
          {showBody ? (
            <MessageBody
              loadExternalImages={false}
              mailboxId={mailboxId}
              message={message}
            />
          ) : null}
        </div>
      </div>
    </>
  );
};

const EmailActivity = ({ mailboxId }: { mailboxId: string }) => {
  const { timeFormat } = useDateTimePreferences();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<string | null>(null);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const selectedRow = useRef<HTMLButtonElement | null>(null);

  const list = useInfiniteQuery({
    ...messagesQueryOptions(mailboxId, "sent", query),
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const messages = list.data?.pages.flatMap((page) => page.messages) ?? [];
  const statuses = useQuery(
    getMessageListDeliveryOptions({
      enabled: messages.length > 0,
      mailboxId,
      messageIds: messages.map((message) => message.id),
    })
  );
  const rows = messages.map((message) => ({
    message,
    status: getAggregateDeliveryStatusFromStatuses(
      statuses.data?.[message.id] ?? []
    ),
  }));
  const visible = issuesOnly
    ? rows.filter(({ status }) => {
        const tone = getDeliveryStatusTone(status);
        return tone === "danger" || tone === "warning";
      })
    : rows;
  const selected = messages.find((message) => message.id === selectedId);

  let emptyMessage = query
    ? "No matching emails."
    : "Emails sent from your app will appear here.";
  if (issuesOnly && messages.length > 0) {
    emptyMessage = "No delivery issues in the loaded emails.";
  }

  const closeSearch = () => {
    setSearch(null);
    setQuery("");
    setSelectedId(null);
    requestAnimationFrame(() => searchTrigger.current?.focus());
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 lg:gap-2 lg:py-2 lg:pr-2">
      <WorkspaceSection
        aria-label="Transactional emails"
        className={cn("w-full lg:w-2/5 lg:max-w-112.5 lg:shrink-0", {
          "max-lg:hidden": selected !== undefined,
        })}
        layout="surface"
      >
        <WorkspaceHeader>
          <div className="flex min-w-0 items-center gap-2">
            {search === null ? (
              <>
                <Text as="h1" className="flex-1" size="lg" weight="medium">
                  Emails
                </Text>
                <Button
                  ref={searchTrigger}
                  chrome="toolbar"
                  onClick={() => {
                    setSearch("");
                  }}
                  size="sm"
                  variant="ghost"
                >
                  <Icon icon={Search01Icon} />
                  Search
                </Button>
              </>
            ) : (
              <form
                className="flex min-w-0 flex-1 items-center gap-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  setQuery(search.trim());
                  setSelectedId(null);
                }}
              >
                <Input
                  aria-label="Search emails"
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- Focus follows the request to open the search field.
                  autoFocus
                  className="min-w-0 flex-1"
                  onChange={(event) => {
                    setSearch(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      closeSearch();
                    }
                  }}
                  placeholder="Recipient or subject"
                  size="sm"
                  value={search}
                />
                <IconButtonTooltip label="Search emails">
                  <Button
                    aria-label="Search emails"
                    chrome="toolbar"
                    size="icon-sm"
                    type="submit"
                    variant="ghost"
                  >
                    <Icon icon={Search01Icon} />
                  </Button>
                </IconButtonTooltip>
                <IconButtonTooltip label="Close search">
                  <Button
                    aria-label="Close search"
                    chrome="toolbar"
                    onClick={closeSearch}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <Icon icon={Cancel01Icon} />
                  </Button>
                </IconButtonTooltip>
              </form>
            )}
            <IconButtonTooltip label="Show only delivery issues in loaded emails">
              <Button
                aria-label="Show only delivery issues in loaded emails"
                aria-pressed={issuesOnly}
                chrome="toolbar"
                onClick={() => {
                  setIssuesOnly(!issuesOnly);
                  setSelectedId(null);
                }}
                size="icon-sm"
                variant="option"
              >
                <Icon icon={FilterHorizontalIcon} />
              </Button>
            </IconButtonTooltip>
            <IconButtonTooltip label="Refresh emails">
              <Button
                aria-label="Refresh emails"
                chrome="toolbar"
                onClick={() => {
                  void list.refetch();
                  if (messages.length > 0) {
                    void statuses.refetch();
                  }
                  if (selected) {
                    void queryClient.invalidateQueries({
                      queryKey: getMessageDeliveryOptions(
                        mailboxId,
                        selected.id
                      ).queryKey,
                    });
                  }
                }}
                pending={list.isFetching && !list.isFetchingNextPage}
                size="icon-sm"
                variant="ghost"
              >
                <Icon icon={Refresh01Icon} />
              </Button>
            </IconButtonTooltip>
          </div>
        </WorkspaceHeader>
        {list.isPending ? <LoadingState label="Loading emails" /> : null}
        {list.isError && !list.isFetchNextPageError ? (
          <SettingsErrorState
            message="Could not load emails."
            onRetry={() => void list.refetch()}
          />
        ) : null}
        {statuses.isError ? (
          <SettingsErrorState
            message="Could not load delivery statuses."
            onRetry={() => void statuses.refetch()}
          />
        ) : null}
        {list.data ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4" key={query}>
            {issuesOnly && statuses.isLoading ? (
              <LoadingState label="Loading delivery statuses" />
            ) : null}
            {visible.length === 0 &&
            !statuses.isLoading &&
            !statuses.isError ? (
              <div className="p-5 text-center">
                <Text tone="muted">{emptyMessage}</Text>
              </div>
            ) : null}
            <ul className="space-y-0.5">
              {visible.map(({ message, status }) => (
                <li key={message.id}>
                  <Button
                    aria-current={
                      selected?.id === message.id ? "true" : undefined
                    }
                    fullWidth
                    onClick={(event) => {
                      selectedRow.current = event.currentTarget;
                      setSelectedId(message.id);
                    }}
                    size="auto"
                    variant="ghost"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <Text as="span" truncate weight="medium">
                        {message.to ||
                          message.cc ||
                          message.bcc ||
                          "Undisclosed recipients"}
                      </Text>
                      <Text
                        as="span"
                        size="caption"
                        tone="muted"
                        truncate
                        weight="normal"
                      >
                        {message.subject || "(No subject)"}
                      </Text>
                    </span>
                    {statuses.data ? <DeliveryPill status={status} /> : null}
                    <span className="min-w-14 shrink-0 text-right whitespace-nowrap tabular-nums">
                      <Text
                        as="span"
                        size="caption"
                        tone="muted"
                        weight="normal"
                      >
                        {formatMessageListDate(message, undefined, timeFormat)}
                      </Text>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
            {list.hasNextPage ? (
              <Button
                fullWidth
                onClick={() => void list.fetchNextPage()}
                pending={list.isFetchingNextPage}
                size="sm"
                variant="ghost"
              >
                {list.isFetchNextPageError
                  ? "Retry loading more emails"
                  : "Load more emails"}
              </Button>
            ) : null}
          </div>
        ) : null}
      </WorkspaceSection>
      <WorkspaceSection
        aria-label="Delivery details"
        className={cn("flex-1", { "max-lg:hidden": selected === undefined })}
        layout="surface"
      >
        {selected ? (
          <EmailDetail
            key={selected.id}
            mailboxId={mailboxId}
            message={selected}
            onClose={() => {
              setSelectedId(null);
              requestAnimationFrame(() => selectedRow.current?.focus());
            }}
          />
        ) : (
          <EmptyMessageState
            title="Delivery details"
            description="Select an email to see its delivery history."
          />
        )}
      </WorkspaceSection>
    </div>
  );
};

export const ConsoleEmails = ({
  organizationId,
}: {
  organizationId: string;
}) => {
  const mailboxId = getOrganizationApiMailboxId(organizationId);
  return <EmailActivity key={mailboxId} mailboxId={mailboxId} />;
};
