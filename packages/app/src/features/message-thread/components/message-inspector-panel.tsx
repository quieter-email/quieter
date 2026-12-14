"use client";

import {
  LeftToRightListBulletIcon,
  Loading03Icon,
  Mail01Icon,
  SourceCodeIcon,
} from "@hugeicons/core-free-icons";
import { MessageDeliverySection } from "@quieter/app/features/message-delivery/components/message-delivery-section";
import type {
  MessageInspectorResult,
  MessageListItem,
} from "@quieter/app/lib/mail";
import { getMessageInspectorOptions } from "@quieter/app/lib/mail/message-inspector-query";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { Pill } from "@quieter/ui/pill";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Surface } from "@quieter/ui/surface";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@quieter/ui/tabs";
import { Text } from "@quieter/ui/text";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

const sentAtFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const MessageHeaders = ({
  inspector,
}: {
  inspector: MessageInspectorResult;
}) => {
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLowerCase();
  const { headers, messageHeaderId } = inspector;
  const rows =
    messageHeaderId?.trim() &&
    !headers.some(({ name }) => name.toLowerCase() === "message-id")
      ? [{ name: "Message-ID", value: messageHeaderId }, ...headers]
      : headers;
  const matches = rows.flatMap(({ name, value }, position) =>
    query === "" ||
    name.toLowerCase().includes(query) ||
    value.toLowerCase().includes(query)
      ? [{ name, position, value }]
      : []
  );

  return (
    <div className="flex h-full flex-col gap-4">
      <Input
        aria-label="Filter headers"
        className="shrink-0"
        onChange={(event) => {
          setFilter(event.target.value);
        }}
        placeholder="Filter headers"
        type="search"
        value={filter}
      />
      {matches.length === 0 ? (
        <output className="text-body-sm text-muted-fg">
          No matching headers.
        </output>
      ) : (
        <dl className="grid scroll-fade-y grid-cols-1 gap-y-1 overflow-y-auto overscroll-contain text-body-sm wrap-anywhere sm:grid-cols-[7.25rem_minmax(0,1fr)] sm:gap-x-4 sm:gap-y-3">
          {matches.map(({ name, value, position }) => (
            <div className="contents" key={position}>
              <dt className="text-muted-fg">{name}</dt>
              <dd className="mb-2 font-mono text-caption sm:mb-0">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
};

const sourceFormats = [
  { label: "Original message", value: "rawText" },
  { label: "Source record", value: "raw" },
  { label: "Message structure", value: "payload" },
] as const;

const MessageSource = ({
  inspector,
  options,
}: {
  inspector: MessageInspectorResult;
  options: (typeof sourceFormats)[number][];
}) => {
  const [format, setFormat] = useState(options.at(0)?.value);
  const selected =
    options.find(({ value }) => value === format) ?? options.at(0);
  if (!selected) {
    return null;
  }
  return (
    <div className="flex h-full flex-col gap-4">
      {options.length > 1 ? (
        <Select
          items={options}
          onValueChange={(value) => {
            if (value !== null) {
              setFormat(value);
            }
          }}
          value={selected.value}
        >
          <SelectTrigger aria-label="Source format">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="w-(--anchor-width)">
            <SelectList>
              {options.map(({ label, value }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectList>
          </SelectContent>
        </Select>
      ) : (
        <Text size="sm" weight="medium">
          {selected.label}
        </Text>
      )}
      <Surface
        className="overflow-y-auto overscroll-contain"
        key={selected.value}
        padding="snug"
      >
        <pre className="font-mono text-caption wrap-anywhere whitespace-pre-wrap">
          {selected.value === "payload"
            ? JSON.stringify(inspector.payload, null, 2)
            : inspector[selected.value]}
        </pre>
      </Surface>
    </div>
  );
};

export const MessageInspectorPanel = ({
  deliveryEnabled,
  mailboxId,
  message,
  open,
  onOpenChange,
  onOpenChangeComplete,
}: {
  deliveryEnabled: boolean;
  mailboxId: string;
  message: MessageListItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
}) => {
  const {
    data: inspector,
    error,
    isPaused,
    refetch,
  } = useQuery(getMessageInspectorOptions(mailboxId, message.id, open));
  const options = sourceFormats.filter(({ value }) =>
    value === "payload"
      ? inspector?.payload !== undefined
      : Boolean(inspector?.[value]?.trim())
  );
  const details = inspector ?? message;
  const sentAt = details.date ? new Date(details.date) : undefined;
  const rows = [
    { label: "From", value: details.from },
    { label: "To", value: details.to },
    { label: "Cc", value: details.cc },
    { label: "Bcc", value: details.bcc },
    { label: "Reply-to", value: details.replyTo },
    {
      label: "Sent",
      value:
        sentAt && !Number.isNaN(sentAt.getTime())
          ? sentAtFormatter.format(sentAt)
          : details.date,
    },
  ].filter(({ value }) => value?.trim());

  return (
    <Dialog
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      open={open}
    >
      <DialogContent
        className={cn("flex max-h-[90dvh] w-[min(92vw,48rem)] flex-col", {
          "h-144": !deliveryEnabled,
          "h-160": deliveryEnabled,
        })}
      >
        <DialogHeader>
          <DialogTitle>Message details</DialogTitle>
        </DialogHeader>
        <Tabs
          className="mx-4 flex min-h-0 flex-1 flex-col"
          defaultValue="overview"
        >
          <TabsList aria-label="Message details" className="shrink-0">
            <TabsTab className="flex-1" value="overview">
              <Icon className="hidden sm:block" icon={Mail01Icon} />
              Overview
            </TabsTab>
            <TabsTab
              className="flex-1"
              disabled={
                !inspector ||
                (inspector.headers.length === 0 &&
                  !inspector.messageHeaderId?.trim())
              }
              value="headers"
            >
              <Icon
                className="hidden sm:block"
                icon={LeftToRightListBulletIcon}
              />
              Headers
            </TabsTab>
            <TabsTab
              className="flex-1"
              disabled={options.length === 0}
              value="source"
            >
              <Icon className="hidden sm:block" icon={SourceCodeIcon} />
              Source
            </TabsTab>
          </TabsList>
          <div className="grid min-h-0 flex-1 grid-rows-1">
            <TabsPanel keepMounted value="overview" variant="crossfade">
              <div className="h-full scroll-fade-y space-y-4 overflow-y-auto overscroll-contain">
                <Surface>
                  <div className="space-y-1 wrap-anywhere">
                    <Text as="h3" size="lg" weight="medium">
                      {inspector?.subject || message.subject || "No subject"}
                    </Text>
                    {details.snippet?.trim() ? (
                      <Text size="sm" tone="muted">
                        {details.snippet}
                      </Text>
                    ) : null}
                  </div>
                </Surface>
                {rows.length > 0 ? (
                  <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-4 gap-y-3 text-body-sm">
                    {rows.map(({ label, value }) => (
                      <div className="contents" key={label}>
                        <dt className="text-muted-fg">{label}</dt>
                        <dd className="wrap-anywhere">{value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {!inspector &&
                  (error ? (
                    <div
                      className="flex flex-wrap items-center justify-between gap-3"
                      role="alert"
                    >
                      <Text tone="destructive">
                        {error.message || "Could not load message details."}
                      </Text>
                      <Button
                        onClick={() => void refetch()}
                        size="sm"
                        variant="secondary"
                      >
                        Try again
                      </Button>
                    </div>
                  ) : (
                    <p
                      aria-live="polite"
                      className="text-body-sm text-muted-fg"
                    >
                      {isPaused
                        ? "Waiting for a connection…"
                        : "Loading message details…"}
                    </p>
                  ))}
                <MessageDeliverySection
                  enabled={deliveryEnabled && open}
                  mailboxId={mailboxId}
                  messageId={message.id}
                />
              </div>
            </TabsPanel>
            <TabsPanel keepMounted value="headers" variant="crossfade">
              {inspector && <MessageHeaders inspector={inspector} />}
            </TabsPanel>
            <TabsPanel value="source" variant="crossfade">
              {inspector && (
                <MessageSource inspector={inspector} options={options} />
              )}
            </TabsPanel>
          </div>
        </Tabs>
        <DialogFooter>
          <DialogCloseButton variant="default">Close</DialogCloseButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

type ApiSourceActionProps = {
  apiSource: MessageListItem["apiSource"];
  isPending: boolean;
  onCreateMailbox: () => void;
};

export const ApiSourceAction = ({
  apiSource,
  isPending,
  onCreateMailbox,
}: ApiSourceActionProps) => {
  if (apiSource === null || apiSource === undefined) {
    return null;
  }
  if (apiSource.canCreateMailbox) {
    return (
      <Button
        chrome="toolbar"
        disabled={isPending}
        onClick={onCreateMailbox}
        size="sm"
        type="button"
        variant="outline"
      >
        {isPending && (
          <Icon aria-hidden size={14} animation="spin" icon={Loading03Icon} />
        )}
        Create mailbox
      </Button>
    );
  }
  if (
    apiSource.senderMailboxId !== null &&
    apiSource.senderMailboxId !== undefined &&
    apiSource.senderMailboxId !== ""
  ) {
    return (
      <Pill size="xs" tone="neutral">
        {apiSource.includedInMailbox
          ? "New sends included"
          : "New sends excluded"}
      </Pill>
    );
  }
  return null;
};
