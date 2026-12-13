"use client";

import {
  Calendar03Icon,
  Clock01Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { ScheduleSendEditor } from "@quieter/app/features/compose/components/schedule-send-picker";
import {
  appEaseOut,
  appMotionDuration,
} from "@quieter/app/features/motion/app-motion";
import { reportActionError, toastError } from "@quieter/app/lib/error-toast";
import {
  formatMessageListDate,
  parseSender,
} from "@quieter/app/lib/gmail/message-utils";
import { refreshCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/index";
import { orpc } from "@quieter/app/lib/orpc";
import { inboxRouteApi } from "@quieter/app/lib/route-apis";
import { splitMailAddressList } from "@quieter/mail/compose/schema";
import { parseStructuredSearchQuery } from "@quieter/mail/search";
import { Button } from "@quieter/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import {
  MailListRowDetails,
  mailListRowFrameVariants,
  mailListRowParts,
  mailListRowSelectionCellVariants,
} from "@quieter/ui/mail-list-row";
import { Pill } from "@quieter/ui/pill";
import { Popover, PopoverContent, PopoverTitle } from "@quieter/ui/popover";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import { m } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { getDemoScheduledMessages } from "../domain/demo-scheduled-messages";
import type { ScheduledMessage } from "../domain/demo-scheduled-messages";
import type { ScheduledSentSource } from "./use-scheduled-sent-rows";

type ScheduledEntry = {
  message: ScheduledMessage;
  source: ScheduledSentSource;
};

const scheduledStatusLabels = {
  cancelled: "Canceled",
  failed: "Needs attention",
  preparing: "Preparing",
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  uncertain: "Checking delivery",
} satisfies Record<ScheduledMessage["status"], string>;

const getScheduledActions = (message: ScheduledMessage) => {
  const undoHeld = message.deliveryKind === "undo";
  const canReschedule = !undoHeld && message.status === "scheduled";
  const canCancel =
    (message.status === "scheduled" && (!undoHeld || message.canUndo)) ||
    message.status === "preparing" ||
    message.status === "failed" ||
    message.status === "cancelled";
  // A held send reads as sent while it is on its way; only states that need
  // the user's attention get a label.
  const statusLabel =
    message.status === "scheduled" ||
    (undoHeld &&
      (message.status === "preparing" ||
        message.status === "sending" ||
        message.status === "sent"))
      ? null
      : scheduledStatusLabels[message.status];
  let cancelLabel = "Cancel send";
  if (message.status === "cancelled" || message.status === "failed") {
    cancelLabel = "Return to Drafts";
  } else if (undoHeld) {
    cancelLabel = "Undo send";
  }
  return { canCancel, canReschedule, cancelLabel, statusLabel, undoHeld };
};

const formatSendTime = (message: ScheduledMessage, viewerTimeZone: string) => {
  const undoHeld = message.deliveryKind === "undo";
  const formatted = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: undoHeld ? undefined : message.timeZone,
  }).format(new Date(message.sendAt));
  return undoHeld || message.timeZone === viewerTimeZone
    ? formatted
    : `${formatted}, ${message.timeZone}`;
};

const ScheduledSentRow = ({
  entry,
  onOpen,
  onReschedule,
  onCancel,
  pending,
  viewerTimeZone,
}: {
  entry: ScheduledEntry;
  onCancel: () => void;
  onOpen: () => void;
  onReschedule: () => void;
  pending: boolean;
  viewerTimeZone: string;
}) => {
  const [hovered, setHovered] = useState(false);
  const { message, source } = entry;
  const recipient = parseSender(
    splitMailAddressList(message.to)[0] ?? message.to
  );
  const recipientLabel =
    recipient.name || recipient.email || recipient.display || "No recipients";
  const subject = message.subject.trim() || "(No subject)";
  const sendTime = formatSendTime(message, viewerTimeZone);
  const { canCancel, canReschedule, cancelLabel, statusLabel, undoHeld } =
    getScheduledActions(message);
  const disabled = pending || source.demo;
  let messageLabel = "Scheduled message";
  if (undoHeld) {
    messageLabel = statusLabel === null ? "Sent message" : "Message";
  }
  const timeLabel = undoHeld ? sendTime : `sends ${sendTime}`;
  const sourceLabel = source.emailAddress ? `, in ${source.emailAddress}` : "";
  const actions =
    canReschedule || canCancel ? (
      <>
        {canReschedule ? (
          <IconButtonTooltip label="Reschedule">
            <Button
              aria-label={`Reschedule ${subject}`}
              data-scheduled-reschedule=""
              disabled={disabled}
              fullWidth
              onClick={onReschedule}
              size="xs"
              type="button"
              variant="row-action"
            >
              <Icon aria-hidden icon={Calendar03Icon} />
            </Button>
          </IconButtonTooltip>
        ) : null}
        {canCancel ? (
          <IconButtonTooltip label={cancelLabel}>
            <Button
              aria-label={`${cancelLabel}: ${subject}`}
              disabled={disabled}
              fullWidth
              onClick={onCancel}
              size="xs"
              type="button"
              variant="row-action"
            >
              <Icon aria-hidden icon={Undo02Icon} />
            </Button>
          </IconButtonTooltip>
        ) : null}
      </>
    ) : undefined;

  return (
    <li className="relative" data-scheduled-send-id={message.id}>
      <div
        className={mailListRowFrameVariants({
          lines: undoHeld ? "two" : "three",
        })}
        onMouseEnter={() => {
          setHovered(true);
        }}
        onMouseLeave={() => {
          setHovered(false);
        }}
      >
        <m.span
          animate={{ opacity: hovered ? 0.65 : 0 }}
          aria-hidden
          className={mailListRowParts.listOverlay}
          initial={false}
          transition={{
            duration: appMotionDuration.feedback,
            ease: appEaseOut,
          }}
        />
        <div aria-hidden className={mailListRowSelectionCellVariants()}>
          <span className="flex size-9.5 items-center justify-center">
            <SenderAvatar
              fallbackLabel={(
                recipientLabel.trim().charAt(0) || "?"
              ).toUpperCase()}
              size="xs"
            />
          </span>
        </div>
        <div className="h-full min-w-0 flex-1">
          <button
            aria-label={`${messageLabel}: ${subject}, to ${recipientLabel}, ${timeLabel}${statusLabel === null ? "" : `, ${statusLabel}`}${sourceLabel}`}
            className={mailListRowParts.listTrigger}
            onClick={onOpen}
            type="button"
          />
          <MailListRowDetails
            actions={actions}
            senderSuffix={
              source.mailboxName ? `from ${source.mailboxName}` : undefined
            }
            footer={
              undoHeld ? undefined : (
                <>
                  <Icon aria-hidden icon={Clock01Icon} size={12} tone="muted" />
                  <time
                    className="min-w-0 truncate"
                    dateTime={message.sendAt}
                    title={sendTime}
                  >
                    {sendTime}
                  </time>
                </>
              )
            }
            inset="balanced"
            metadata={
              statusLabel === null ? undefined : (
                <Pill
                  shape="round"
                  size="xs"
                  tone={message.status === "failed" ? "destructive" : "neutral"}
                >
                  {statusLabel}
                </Pill>
              )
            }
            sender={recipientLabel}
            senderEmail={recipient.name ? recipient.email : ""}
            senderPrefix="To "
            subject={subject}
            timestamp={
              undoHeld ? (
                <time dateTime={message.sendAt} title={sendTime}>
                  {formatMessageListDate({ date: message.sendAt })}
                </time>
              ) : null
            }
            touchActions={undoHeld ? actions : undefined}
          />
        </div>
      </div>
    </li>
  );
};

export const ScheduledSentRows = ({
  queries,
  searchQuery = "",
  sources,
}: {
  queries: readonly UseQueryResult<ScheduledMessage[]>[];
  searchQuery?: string;
  sources: readonly ScheduledSentSource[];
}) => {
  const queryClient = useQueryClient();
  const navigate = inboxRouteApi.useNavigate();
  const reviewId = inboxRouteApi.useSearch({
    select: (search) => search.scheduledSendId,
  });
  // oxlint-disable-next-line react/hook-use-state -- Preview examples keep their initial send dates.
  const [demoMessages] = useState(getDemoScheduledMessages);
  const { timeZone: viewerTimeZone } = Intl.DateTimeFormat().resolvedOptions();
  const [selected, setSelected] = useState<{
    id: string;
    mailboxId: string;
    rescheduling: boolean;
  } | null>(null);
  // Rescheduling from a row edits the time beside that row; the details view keeps its own editor.
  const [rowReschedule, setRowReschedule] = useState<{
    id: string;
    mailboxId: string;
  } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const findRow = (id: string) =>
    listRef.current?.querySelector<HTMLElement>(
      `li[data-scheduled-send-id="${CSS.escape(id)}"]`
    ) ?? null;
  const closeDetails = () => {
    setSelected(null);
    if (reviewId) {
      void navigate({
        replace: true,
        search: (previous) => ({
          ...previous,
          scheduledSendId: undefined,
        }),
        to: ".",
      });
    }
  };
  const entries = sources
    .flatMap((source, index): ScheduledEntry[] => {
      if (source.demo) {
        return demoMessages.map((message) => ({ message, source }));
      }
      return (queries[index]?.data ?? []).map((message) => ({
        message,
        source,
      }));
    })
    .toSorted(
      (left, right) =>
        left.message.sendAt.localeCompare(right.message.sendAt) ||
        left.message.id.localeCompare(right.message.id)
    );

  // Messages leave the list once delivered, so refresh Sent to show them there.
  const deliveringIdsRef = useRef(new Map<string, Set<string>>());
  useEffect(() => {
    for (const [index, source] of sources.entries()) {
      const data = queries[index]?.data;
      if (source.demo || data === undefined) {
        continue;
      }
      const previous = deliveringIdsRef.current.get(source.mailboxId);
      const current = new Set(
        data
          .filter(
            (message) =>
              message.status === "preparing" ||
              message.status === "scheduled" ||
              message.status === "sending" ||
              message.status === "uncertain"
          )
          .map((message) => message.id)
      );
      deliveringIdsRef.current.set(source.mailboxId, current);
      const listedIds = new Set(data.map((message) => message.id));
      if (
        previous !== undefined &&
        [...previous].some((id) => !listedIds.has(id))
      ) {
        void (async () => {
          try {
            await refreshCachedMailboxQueries(
              queryClient,
              source.mailboxId,
              "sent"
            );
          } catch (error) {
            reportActionError(error, {
              boundary: "scheduled-send-sent-refresh",
            });
          }
        })();
      }
    }
  }, [queries, queryClient, sources]);

  const invalidateList = async (mailboxId: string) => {
    await queryClient.invalidateQueries({
      queryKey: orpc.scheduledSends.list.queryOptions({
        input: { mailboxId },
      }).queryKey,
    });
  };
  const cancelMutation = useMutation({
    ...orpc.scheduledSends.cancel.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "scheduled-send-cancel" });
    },
    onSuccess: async (result, variables) => {
      deliveringIdsRef.current.get(variables.mailboxId)?.delete(variables.id);
      closeDetails();
      if (result.deliveryKind === "undo") {
        toast.dismiss(`held-send:${result.sendOperationId}`);
        toast.dismiss(`held-send:${result.sendOperationId}:failed`);
        if (result.draftId === null) {
          toast.info("Send undone. Returning your message to Drafts.");
        } else {
          toast.success("Send undone. Your message is back in Drafts.");
        }
      } else if (result.draftId === null) {
        toast.info("Sending canceled. Returning the message to Drafts.");
      } else {
        toast.success("Sending canceled. Message returned to Drafts.");
      }
      await Promise.all([
        invalidateList(variables.mailboxId),
        refreshCachedMailboxQueries(queryClient, variables.mailboxId, "drafts"),
      ]).catch((error: unknown) => {
        reportActionError(error, { boundary: "scheduled-send-cancel-refresh" });
      });
    },
  });
  const rescheduleMutation = useMutation({
    ...orpc.scheduledSends.reschedule.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "scheduled-send-reschedule" });
    },
    onSuccess: async (_data, variables) => {
      closeDetails();
      setRowReschedule(null);
      toast.success("Send time updated.");
      await invalidateList(variables.mailboxId);
    },
  });
  const pending = cancelMutation.isPending || rescheduleMutation.isPending;
  const cancel = (entry: ScheduledEntry) => {
    if (entry.source.demo) {
      return;
    }
    cancelMutation.mutate({
      id: entry.message.id,
      mailboxId: entry.source.mailboxId,
    });
  };

  const selectedEntry = entries.find(({ message, source }) =>
    selected
      ? message.id === selected.id && source.mailboxId === selected.mailboxId
      : message.id === reviewId
  );
  const selectedMessage = selectedEntry?.message;
  const selectedActions =
    selectedMessage === undefined ? null : getScheduledActions(selectedMessage);
  const rescheduling =
    selected?.rescheduling === true && selectedActions?.canReschedule === true;
  const rowRescheduleEntry =
    rowReschedule === null
      ? undefined
      : entries.find(
          ({ message, source }) =>
            message.id === rowReschedule.id &&
            source.mailboxId === rowReschedule.mailboxId &&
            getScheduledActions(message).canReschedule
        );
  let dialogTitle = "Scheduled message";
  if (rescheduling) {
    dialogTitle = "Reschedule send";
  } else if (selectedActions?.undoHeld === true) {
    dialogTitle =
      selectedActions.statusLabel === null ? "Sent message" : "Message";
  }
  const preview = useQuery({
    ...orpc.scheduledSends.preview.queryOptions({
      input: {
        id: selectedMessage?.id ?? "",
        mailboxId: selectedEntry?.source.mailboxId ?? "",
      },
    }),
    enabled:
      selectedEntry !== undefined &&
      !selectedEntry.source.demo &&
      !rescheduling,
  });
  const searchText = parseStructuredSearchQuery(searchQuery)
    .text.trim()
    .toLowerCase();
  const visibleEntries = entries.filter(({ message }) =>
    [message.subject, message.to].some((value) =>
      value.toLowerCase().includes(searchText)
    )
  );

  return (
    <>
      {sources.map((source, index) => {
        const query = queries[index];
        if (source.demo || !query?.isError) {
          return null;
        }
        return (
          <div
            className="flex items-center justify-between gap-2 px-4 py-2"
            key={source.mailboxId}
          >
            <Text size="caption" tone="destructive">
              {source.emailAddress
                ? `Could not load scheduled messages for ${source.emailAddress}.`
                : "Could not load scheduled messages."}
            </Text>
            <Button
              disabled={query.isFetching}
              onClick={() => {
                void query.refetch();
              }}
              size="xs"
              type="button"
              variant="secondary"
            >
              Retry
            </Button>
          </div>
        );
      })}
      {visibleEntries.length > 0 && (
        <ul
          aria-label="Sent and scheduled messages"
          className="flex flex-col gap-0.5"
          ref={listRef}
        >
          {visibleEntries.map((entry) => (
            <ScheduledSentRow
              entry={entry}
              key={`${entry.source.mailboxId}:${entry.message.id}`}
              onCancel={() => {
                cancel(entry);
              }}
              onOpen={() => {
                setSelected({
                  id: entry.message.id,
                  mailboxId: entry.source.mailboxId,
                  rescheduling: false,
                });
              }}
              onReschedule={() => {
                setRowReschedule({
                  id: entry.message.id,
                  mailboxId: entry.source.mailboxId,
                });
              }}
              pending={pending}
              viewerTimeZone={viewerTimeZone}
            />
          ))}
        </ul>
      )}
      <Popover
        onOpenChange={(open) => {
          if (!open && !rescheduleMutation.isPending) {
            setRowReschedule(null);
          }
        }}
        open={rowRescheduleEntry !== undefined}
      >
        <PopoverContent
          align="end"
          anchor={() =>
            rowReschedule === null ? null : findRow(rowReschedule.id)
          }
          finalFocus={() => {
            const row =
              rowReschedule === null ? null : findRow(rowReschedule.id);
            return (
              row?.querySelector<HTMLElement>(
                "[data-scheduled-reschedule]:not(:disabled)"
              ) ??
              row?.querySelector<HTMLElement>("button") ??
              true
            );
          }}
          size="sm"
        >
          {rowRescheduleEntry === undefined ? null : (
            <div className="space-y-4">
              <PopoverTitle>Reschedule send</PopoverTitle>
              <ScheduleSendEditor
                initial={{
                  sendAt: rowRescheduleEntry.message.sendAt,
                  timeZone: rowRescheduleEntry.message.timeZone,
                }}
                key={rowRescheduleEntry.message.id}
                onCancel={() => {
                  setRowReschedule(null);
                }}
                onConfirm={(value) => {
                  rescheduleMutation.mutate({
                    ...value,
                    id: rowRescheduleEntry.message.id,
                    mailboxId: rowRescheduleEntry.source.mailboxId,
                  });
                }}
                pending={rescheduleMutation.isPending}
                submitDisabled={rowRescheduleEntry.source.demo}
                submitLabel="Save send time"
              />
            </div>
          )}
        </PopoverContent>
      </Popover>
      <Dialog
        onOpenChange={(open) => {
          if (!open && !pending) {
            closeDetails();
          }
        }}
        open={selectedEntry !== undefined}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
          </DialogHeader>
          {selectedEntry !== undefined && rescheduling ? (
            <DialogBody>
              <ScheduleSendEditor
                initial={{
                  sendAt: selectedEntry.message.sendAt,
                  timeZone: selectedEntry.message.timeZone,
                }}
                key={selectedEntry.message.id}
                onCancel={() => {
                  closeDetails();
                }}
                onConfirm={(value) => {
                  rescheduleMutation.mutate({
                    ...value,
                    id: selectedEntry.message.id,
                    mailboxId: selectedEntry.source.mailboxId,
                  });
                }}
                pending={rescheduleMutation.isPending}
                submitDisabled={selectedEntry.source.demo}
                submitLabel="Save send time"
              />
            </DialogBody>
          ) : null}
          {selectedEntry !== undefined &&
          selectedMessage !== undefined &&
          selectedActions !== null &&
          !rescheduling ? (
            <>
              <DialogBody spacing="3">
                <div className="space-y-1">
                  <Text as="p" size="sm" truncate weight="medium">
                    {selectedMessage.subject.trim() || "(No subject)"}
                  </Text>
                  <Text
                    as="p"
                    size="caption"
                    title={selectedMessage.to}
                    tone="muted"
                    truncate
                  >
                    To {selectedMessage.to}
                  </Text>
                  {preview.data?.recipients.cc ? (
                    <Text as="p" size="caption" tone="muted">
                      Cc {preview.data.recipients.cc}
                    </Text>
                  ) : null}
                  {preview.data?.recipients.bcc ? (
                    <Text as="p" size="caption" tone="muted">
                      Bcc {preview.data.recipients.bcc}
                    </Text>
                  ) : null}
                  <Text as="p" size="caption" tone="muted">
                    {selectedActions.undoHeld ? null : "Scheduled for "}
                    <time dateTime={selectedMessage.sendAt}>
                      {formatSendTime(selectedMessage, viewerTimeZone)}
                    </time>
                  </Text>
                </div>
                {selectedActions.statusLabel === null ? null : (
                  <Pill
                    size="xs"
                    tone={
                      selectedMessage.status === "failed"
                        ? "destructive"
                        : "neutral"
                    }
                  >
                    {selectedActions.statusLabel}
                  </Pill>
                )}
                {selectedMessage.errorMessage ? (
                  <Text as="p" size="caption" tone="destructive">
                    {selectedMessage.errorMessage}
                  </Text>
                ) : null}
                {selectedMessage.status === "uncertain" ? (
                  <Text as="p" size="caption" tone="muted">
                    Check Sent before sending another copy.
                  </Text>
                ) : null}
                {preview.data ? (
                  <>
                    {preview.data.bodyText ? (
                      <Text
                        as="p"
                        className="wrap-break-word whitespace-pre-wrap"
                        size="sm"
                      >
                        {preview.data.bodyText}
                      </Text>
                    ) : null}
                    {preview.data.attachments.length > 0 ? (
                      <Text as="p" size="caption" tone="muted">
                        Files{" "}
                        {preview.data.attachments
                          .map(({ name }) => name)
                          .join(", ")}
                      </Text>
                    ) : null}
                  </>
                ) : null}
                {preview.isFetching ? (
                  <Text as="p" size="caption" tone="muted">
                    Loading message…
                  </Text>
                ) : null}
                {preview.isError ? (
                  <Text as="p" size="caption" tone="destructive">
                    Could not load the message preview.
                  </Text>
                ) : null}
                <Text as="p" size="caption" tone="muted">
                  {selectedActions.undoHeld
                    ? "Undo send is available only during its short hold."
                    : "Pending messages send automatically, even when Quieter is closed. Canceling returns a message to Drafts."}
                </Text>
              </DialogBody>
              <DialogFooter>
                {selectedActions.canCancel ? (
                  <Button
                    disabled={pending || selectedEntry.source.demo}
                    onClick={() => {
                      cancel(selectedEntry);
                    }}
                    type="button"
                    variant="secondary"
                  >
                    {selectedActions.cancelLabel}
                  </Button>
                ) : null}
                {selectedActions.canReschedule ? (
                  <Button
                    disabled={pending || selectedEntry.source.demo}
                    onClick={() => {
                      setSelected({
                        id: selectedMessage.id,
                        mailboxId: selectedEntry.source.mailboxId,
                        rescheduling: true,
                      });
                    }}
                    type="button"
                  >
                    Reschedule
                  </Button>
                ) : (
                  <Button
                    onClick={() => {
                      closeDetails();
                    }}
                    type="button"
                  >
                    Done
                  </Button>
                )}
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
};
