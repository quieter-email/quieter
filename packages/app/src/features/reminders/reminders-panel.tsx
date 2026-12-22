"use client";

import { Add01Icon, ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { ORPCError } from "@orpc/client";
import {
  useMailboxRouteSearch,
  useMailboxSearchActions,
} from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { toastError } from "@quieter/app/lib/error-toast";
import { rpc } from "@quieter/app/lib/orpc";
import { getZonedDateTimeFields } from "@quieter/calendar/time";
import type { Reminder, ReminderTarget } from "@quieter/mail/reminders";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Tabs, TabsList, TabsTab } from "@quieter/ui/tabs";
import { Text } from "@quieter/ui/text";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useRef, useState } from "react";

import { ReminderActions } from "./reminder-actions";
import { ReminderDetails } from "./reminder-details";
import { ReminderEditor } from "./reminder-editor";
import type { ReminderEditorValues } from "./reminder-editor";
import { ReminderMailContext } from "./reminder-mail-context";
import { cacheReminder, useReminderMutation } from "./reminder-mutations";
import { ReminderOptions } from "./reminder-options";
import {
  changeUiReminder,
  createUiReminder,
  readDemoReminders,
  reminderHistoryOptions,
  reminderListOptions,
  useReminderClock,
} from "./reminder-query";
import { ReminderRowTime } from "./reminder-row-time";
import { getReminderPresetTime } from "./reminder-time";

export type NewReminderRequest = {
  mailboxId: string;
  title: string;
  target: ReminderTarget;
  schedule?: Pick<ReminderEditorValues, "dueAt" | "timeZone">;
};

export type ReminderOpenRequest =
  | (NewReminderRequest & { id: string })
  | { id: string; mailboxId: string; reminderId: string }
  | { id: string; mailboxId: string; reminder: Reminder };

type ReminderEditScreen = {
  kind: "edit";
  reminder: Reminder;
  requestId: string;
  initial?: ReminderEditorValues;
  needsReload?: true;
};

type ReminderScreen =
  | { kind: "list" }
  | { kind: "detail"; reminderId: string }
  | { kind: "new"; initial: ReminderEditorValues; requestId: string }
  | ReminderEditScreen;

const ReminderItem = ({
  reminder,
  now,
  demo,
  onOpen,
  onEdit,
}: {
  reminder: Reminder;
  now: number;
  demo: boolean;
  onOpen: () => void;
  onEdit: () => void;
}) => {
  const mutation = useReminderMutation({ demo, reminder });
  const active = reminder.status === "active";
  let status: string | null = null;
  if (reminder.status === "suspended") {
    status = "Paused";
  } else if (reminder.status === "completed") {
    status = "Completed";
  } else if (reminder.status === "cancelled") {
    status = "Cancelled";
  } else if (reminder.evaluationStatus === "pending") {
    status = "Checking reply";
  } else if (reminder.target.kind === "thread" && reminder.target.condition) {
    status = "If no reply";
  }
  return (
    <li className="group/reminder flex min-h-15.5 items-center gap-1">
      <Checkbox
        aria-label={active ? `Complete ${reminder.title}` : reminder.status}
        className="me-1.5"
        checked={reminder.status === "completed"}
        disabled={!active || mutation.isPending}
        onCheckedChange={() => {
          mutation.mutate({ kind: "complete" });
        }}
        variant="completion"
      >
        <CheckboxIndicator />
      </Checkbox>
      <div className="flex min-w-0 flex-1 flex-col items-start">
        <Button
          className="max-w-full"
          onClick={onOpen}
          size="text"
          title={reminder.title}
          variant="ghost"
        >
          <Text as="span" size="sm" tone="default" truncate weight="normal">
            {reminder.title}
          </Text>
        </Button>
        <div className="ms-px flex">
          <ReminderRowTime now={now} reminder={reminder} />
        </div>
        {reminder.target.kind === "thread" ? (
          <ReminderMailContext
            mailboxId={reminder.mailboxId}
            target={reminder.target}
          />
        ) : null}
        {status ? (
          <span className="text-micro text-muted-fg">{status}</span>
        ) : null}
      </div>
      <div className="shrink-0 opacity-0 transition-opacity group-focus-within/reminder:opacity-100 group-hover/reminder:opacity-100 has-aria-expanded:opacity-100 [@media(pointer:coarse)]:opacity-100">
        <ReminderActions
          demo={demo}
          onDetails={onOpen}
          onEdit={onEdit}
          reminder={reminder}
        />
      </div>
    </li>
  );
};

export const RemindersPanel = ({
  mailboxId,
  demo = false,
  request,
}: {
  mailboxId: string;
  demo?: boolean;
  request?: ReminderOpenRequest | null;
}) => {
  const client = useQueryClient();
  const navigate = useMailboxSearchActions();
  const route = useMailboxRouteSearch();
  const calendarTimeZone =
    route.workspace === "calendar" ? route.calendarTimeZone : undefined;
  const mode = demo ? "demo" : "remote";
  const [view, setView] = useState<"active" | "history">("active");
  const [screen, setScreen] = useState<ReminderScreen>(() => {
    if (!request) {
      return { kind: "list" };
    }
    if ("reminder" in request) {
      return {
        kind: "edit",
        reminder: request.reminder,
        requestId: request.id,
      };
    }
    if ("reminderId" in request) {
      return { kind: "detail", reminderId: request.reminderId };
    }
    const timeZone =
      request.schedule?.timeZone ??
      calendarTimeZone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone;
    return {
      initial: {
        dueAt:
          request.schedule?.dueAt ??
          getReminderPresetTime({ days: 1, timeZone }),
        target: request.target,
        timeZone,
        title: request.title,
      },
      kind: "new",
      requestId: request.id,
    };
  });
  const editor = useRef<{ dirty: boolean }>(null);
  const [discardTarget, setDiscardTarget] = useState<ReminderScreen | null>(
    null
  );
  const leaveEditor = (target: ReminderScreen) => {
    if (
      editor.current?.dirty === true ||
      (screen.kind === "edit" && screen.initial)
    ) {
      setDiscardTarget(target);
    } else {
      setScreen(target);
    }
  };
  const showList = mailboxId !== "" && screen.kind === "list";
  const upcoming = useQuery({
    ...reminderListOptions(mailboxId, "active", demo),
    enabled: showList && view === "active",
  });
  const history = useInfiniteQuery({
    ...reminderHistoryOptions(mailboxId, demo),
    enabled: showList && view === "history",
  });
  const reminders = view === "active" ? upcoming : history;
  let selectedId: string | null = null;
  if (screen.kind === "detail") {
    selectedId = screen.reminderId;
  } else if (screen.kind === "edit") {
    selectedId = screen.reminder.id;
  }
  const selected = useQuery({
    enabled: screen.kind === "detail",
    queryFn: async ({ signal }) => {
      if (selectedId === null) {
        return null;
      }
      if (demo) {
        return (
          readDemoReminders(client, mailboxId).find(
            (item) => item.id === selectedId
          ) ?? null
        );
      }
      return await rpc.reminders.get(
        { mailboxId, reminderId: selectedId },
        { signal }
      );
    },
    queryKey: ["reminders", mailboxId, mode, "detail", selectedId],
  });
  const reloadEdit = async (
    edit: ReminderEditScreen,
    draft: ReminderEditorValues
  ) => {
    try {
      const { data: latest } = await selected.refetch({ throwOnError: true });
      if (!latest || latest.version <= edit.reminder.version) {
        throw new Error("The latest reminder version is unavailable.");
      }
      const original = edit.reminder;
      const scheduleChanged =
        draft.dueAt !== original.dueAt || draft.timeZone !== original.timeZone;
      const targetChanged =
        draft.target.kind !== original.target.kind ||
        (draft.target.kind === "thread" &&
          original.target.kind === "thread" &&
          (draft.target.anchorMessageId !== original.target.anchorMessageId ||
            draft.target.threadId !== original.target.threadId ||
            draft.target.condition !== original.target.condition));
      setScreen((current) =>
        current === edit
          ? {
              initial: {
                dueAt: scheduleChanged ? draft.dueAt : latest.dueAt,
                target: targetChanged ? draft.target : latest.target,
                timeZone: scheduleChanged ? draft.timeZone : latest.timeZone,
                title:
                  draft.title === original.title ? latest.title : draft.title,
              },
              kind: "edit",
              reminder: latest,
              requestId: edit.requestId,
            }
          : current
      );
    } catch (error) {
      setScreen((current) =>
        current === edit ? { ...edit, needsReload: true } : current
      );
      toastError(error, {
        boundary: "reminder-reload",
        fallback: "Could not reload the reminder. Please try again.",
      });
    }
  };
  const save = useMutation({
    mutationFn: async (values: ReminderEditorValues) => {
      if (screen.kind === "edit") {
        if (screen.needsReload) {
          await reloadEdit(screen, values);
          return null;
        }
        return await changeUiReminder(
          client,
          {
            command: { kind: "edit", ...values },
            expectedVersion: screen.reminder.version,
            mailboxId,
            reminderId: screen.reminder.id,
          },
          demo
        );
      }
      return await createUiReminder(
        client,
        {
          ...values,
          ifNoActiveThreadReminder:
            screen.kind === "new" &&
            screen.initial.target.kind === "thread" &&
            values.target.kind === "thread"
              ? true
              : undefined,
          mailboxId,
          requestId:
            screen.kind === "new" ? screen.requestId : crypto.randomUUID(),
        },
        demo
      );
    },
    onError: async (error, values) => {
      toastError(error, {
        boundary: "reminder-save",
        fallback: "Could not save the reminder. Please try again.",
      });
      if (
        screen.kind === "edit" &&
        error instanceof ORPCError &&
        error.code === "CONFLICT"
      ) {
        await reloadEdit(screen, values);
      }
    },
    onSuccess: async (reminder) => {
      if (reminder === null) {
        return;
      }
      cacheReminder({ client, demo, reminder });
      setScreen({ kind: "detail", reminderId: reminder.id });
      await client.invalidateQueries({
        queryKey: ["reminders", mailboxId, mode],
      });
    },
  });
  const items =
    view === "active"
      ? (upcoming.data?.items ?? []).filter(
          (item) => item.status === "active" || item.status === "suspended"
        )
      : (history.data?.pages.flatMap((page) => page.items) ?? []);
  const now = useReminderClock(items);
  const today = new Date(now).toISOString();
  const listError =
    view === "active" ? upcoming.isError : history.isLoadingError;
  const groups =
    view === "history"
      ? [{ items, title: "History" }]
      : [
          {
            items: items.filter(
              (item) =>
                item.status === "active" && Date.parse(item.dueAt) <= now
            ),
            title: "Due now",
          },
          {
            items: items.filter(
              (item) =>
                item.status === "active" &&
                Date.parse(item.dueAt) > now &&
                getZonedDateTimeFields({
                  instant: item.dueAt,
                  timeZone: item.timeZone,
                }).date ===
                  getZonedDateTimeFields({
                    instant: today,
                    timeZone: item.timeZone,
                  }).date
            ),
            title: "Later today",
          },
          {
            items: items.filter(
              (item) =>
                item.status === "active" &&
                Date.parse(item.dueAt) > now &&
                getZonedDateTimeFields({
                  instant: item.dueAt,
                  timeZone: item.timeZone,
                }).date !==
                  getZonedDateTimeFields({
                    instant: today,
                    timeZone: item.timeZone,
                  }).date
            ),
            title: "After today",
          },
          {
            items: items.filter((item) => item.status === "suspended"),
            title: "Paused",
          },
        ];
  const handleEdit = (reminder: Reminder) => {
    setScreen({
      kind: "edit",
      reminder,
      requestId: crypto.randomUUID(),
    });
  };
  const open = (reminder: Reminder) => {
    cacheReminder({ client, demo, reminder });
    setScreen({ kind: "detail", reminderId: reminder.id });
  };
  const openMail = (reminder: Reminder) => {
    if (reminder.target.kind === "thread") {
      void navigate({
        mailbox: "inbox",
        mailboxId,
        messageId: reminder.target.anchorMessageId,
        threadId: reminder.target.threadId,
        workspace: null,
      });
    }
  };
  let submitLabel = "Set reminder";
  let editFeedback: string | null = null;
  if (screen.kind === "edit") {
    submitLabel = "Save changes";
    if (screen.needsReload) {
      submitLabel = "Reload reminder";
      editFeedback =
        "Reload the latest reminder to review your draft before saving.";
    } else if (screen.initial) {
      editFeedback =
        "This reminder changed. Review your updated draft before saving.";
    }
  }
  let loadMoreLabel = "Load more";
  if (history.isFetchingNextPage) {
    loadMoreLabel = "Loading more...";
  } else if (history.isFetchNextPageError) {
    loadMoreLabel = "Try loading more again";
  }
  return (
    <section aria-label="Reminders" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-8 items-center justify-between gap-2 ps-4 pe-2.5">
        {screen.kind === "list" ? (
          <Tabs
            value={view}
            onValueChange={(value: unknown) => {
              if (value === "active" || value === "history") {
                setView(value);
              }
            }}
          >
            <TabsList aria-label="Reminder view">
              <TabsTab value="active" variant="plain">
                Upcoming
              </TabsTab>
              <TabsTab value="history" variant="plain">
                History
              </TabsTab>
            </TabsList>
          </Tabs>
        ) : (
          <Button
            disabled={save.isPending}
            onClick={() => {
              leaveEditor({ kind: "list" });
            }}
            size="sm"
            variant="subtle-link"
          >
            <Icon icon={ArrowLeft01Icon} />
            Reminders
          </Button>
        )}
        <div className="flex shrink-0 items-center gap-1">
          {demo || screen.kind !== "list" ? null : (
            <ReminderOptions mailboxId={mailboxId} />
          )}
          {screen.kind === "detail" && selected.data ? (
            <ReminderActions
              demo={demo}
              onEdit={() => {
                if (selected.data) {
                  handleEdit(selected.data);
                }
              }}
              reminder={selected.data}
            />
          ) : null}
          {screen.kind === "list" ? (
            <IconButtonTooltip label="New reminder">
              <Button
                aria-label="New reminder"
                size="icon"
                variant="ghost"
                onClick={() => {
                  const timeZone =
                    calendarTimeZone ??
                    Intl.DateTimeFormat().resolvedOptions().timeZone;
                  setScreen({
                    initial: {
                      dueAt: getReminderPresetTime({ days: 1, timeZone }),
                      target: { kind: "standalone" },
                      timeZone,
                      title: "",
                    },
                    kind: "new",
                    requestId: crypto.randomUUID(),
                  });
                }}
              >
                <Icon aria-hidden icon={Add01Icon} />
              </Button>
            </IconButtonTooltip>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5.5 pt-2 pb-4">
        {screen.kind === "new" || screen.kind === "edit" ? (
          <div className="space-y-5">
            <Text as="h2" size="sm" weight="normal">
              {screen.kind === "edit" ? "Edit reminder" : "New reminder"}
            </Text>
            {editFeedback ? (
              <output className="block text-body-sm text-muted-fg">
                {editFeedback}
              </output>
            ) : null}
            <ReminderEditor
              ref={editor}
              focusTitleOnOpen={!save.isPending}
              initial={
                screen.kind === "edit"
                  ? (screen.initial ?? screen.reminder)
                  : screen.initial
              }
              key={
                screen.kind === "edit"
                  ? `${screen.requestId}:${screen.reminder.version}`
                  : screen.requestId
              }
              mailboxId={mailboxId}
              onCancel={() => {
                leaveEditor(
                  screen.kind === "edit"
                    ? { kind: "detail", reminderId: screen.reminder.id }
                    : { kind: "list" }
                );
              }}
              onSave={({ title: nextTitle, dueAt, timeZone, target }) => {
                save.mutate({ dueAt, target, timeZone, title: nextTitle });
              }}
              pending={save.isPending}
              submitLabel={submitLabel}
            />
          </div>
        ) : null}
        {screen.kind === "detail" && selected.isPending ? (
          <output className="block py-4 text-body-sm text-muted-fg">
            Loading reminder...
          </output>
        ) : null}
        {screen.kind === "detail" && selected.data ? (
          <ReminderDetails
            demo={demo}
            onEdit={handleEdit}
            onOpenMail={() => {
              if (selected.data) {
                openMail(selected.data);
              }
            }}
            reminder={selected.data}
          />
        ) : null}
        {screen.kind === "detail" && !selected.isPending && !selected.data ? (
          <div className="space-y-3 py-4" role="alert">
            <p className="text-body-sm">Could not load this reminder.</p>
            <Button
              onClick={() => {
                void selected.refetch();
              }}
              variant="secondary"
            >
              Try again
            </Button>
          </div>
        ) : null}
        {screen.kind === "list" ? (
          <>
            {reminders.isPending ? (
              <output className="block py-6 text-body-sm text-muted-fg">
                Loading reminders...
              </output>
            ) : null}
            {listError ? (
              <div className="space-y-3 py-6" role="alert">
                <p className="text-body-sm">Could not load reminders.</p>
                <Button
                  onClick={() => {
                    void reminders.refetch();
                  }}
                  variant="secondary"
                >
                  Try again
                </Button>
              </div>
            ) : null}
            {!reminders.isPending && !listError && items.length === 0 ? (
              <Text size="sm" tone="muted">
                {view === "active"
                  ? "No upcoming reminders."
                  : "No past reminders."}
              </Text>
            ) : null}
            {!reminders.isPending && !listError
              ? groups
                  .filter((group) => group.items.length > 0)
                  .map((group) => (
                    <div className="mt-6 first:mt-0" key={group.title}>
                      {view === "active" && (
                        <h3 className="text-micro text-muted-fg">
                          {group.title}
                        </h3>
                      )}
                      <ul>
                        {group.items
                          .toSorted(
                            (left, right) =>
                              Date.parse(left.dueAt) - Date.parse(right.dueAt)
                          )
                          .map((reminder) => (
                            <ReminderItem
                              demo={demo}
                              key={reminder.id}
                              now={now}
                              onEdit={() => {
                                handleEdit(reminder);
                              }}
                              onOpen={() => {
                                open(reminder);
                              }}
                              reminder={reminder}
                            />
                          ))}
                      </ul>
                    </div>
                  ))
              : null}
            {view === "history" && history.hasNextPage ? (
              <Button
                className="mt-4"
                disabled={history.isFetching}
                onClick={() => {
                  void history.fetchNextPage({ cancelRefetch: false });
                }}
                size="sm"
                variant="secondary"
              >
                {loadMoreLabel}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      {demo ? (
        <div className="px-5.5 pb-4">
          <Text size="caption" tone="muted">
            Demo reminders stay in this browser session.
          </Text>
        </div>
      ) : null}
      <AlertDialog
        open={discardTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setDiscardTarget(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to this reminder will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton>Keep editing</AlertDialogCloseButton>
            <AlertDialogCloseButton
              variant="destructive"
              onClick={() => {
                if (discardTarget) {
                  setScreen(discardTarget);
                }
              }}
            >
              Discard changes
            </AlertDialogCloseButton>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
};
