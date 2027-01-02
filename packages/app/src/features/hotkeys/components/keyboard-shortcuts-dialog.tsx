"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { mailFeatures } from "@quieter/app/env";
import {
  getShortcutDisplay,
  KEYBOARD_SHORTCUTS,
} from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import type {
  KeyboardShortcut,
  KeyboardShortcutId,
} from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import { SettingsCard } from "@quieter/app/features/settings/components/settings-layout";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { cn } from "@quieter/ui/cn";
import {
  FullPageDialog,
  FullPageDialogBody,
  FullPageDialogClose,
  FullPageDialogContent,
  FullPageDialogHeader,
  FullPageDialogTitle,
} from "@quieter/ui/full-page-dialog";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Kbd } from "@quieter/ui/kbd";
import { useFormatForDisplay } from "@tanstack/react-hotkeys";

import type { AppCommand } from "../domain/app-commands";

type KeyboardShortcutsDialogProps = {
  commands?: readonly AppCommand[];
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

type ShortcutViewItem = {
  context?: string;
  equivalent?: KeyboardShortcutId;
  id: KeyboardShortcutId;
  label?: string;
};

type ShortcutViewSection = {
  items: readonly ShortcutViewItem[];
  title: string;
};

const SHORTCUT_VIEW_SECTIONS: readonly ShortcutViewSection[] = [
  {
    items: [
      { id: "show-keyboard-shortcuts" },
      { id: "show-command-palette" },
      { id: "compose" },
      { id: "focus-search" },
      { context: "Desktop", id: "toggle-sidebar" },
      { id: "undo-mail-action" },
      { context: "Compose", id: "compose-send" },
    ],
    title: "Basics",
  },
  {
    items: [
      { id: "go-important", label: "Important" },
      { id: "go-inbox", label: "Inbox" },
      { id: "go-done", label: "Done" },
      { id: "go-later", label: "Later" },
      { id: "go-sent", label: "Sent" },
      { id: "go-drafts", label: "Drafts" },
      { id: "go-unread", label: "Unread" },
      { context: "Gmail or All inboxes", id: "go-spam", label: "Spam" },
      { context: "Gmail or All inboxes", id: "go-trash", label: "Trash" },
    ],
    title: "Go to",
  },
  {
    items: [
      { id: "list-next-conversation" },
      { id: "list-previous-conversation" },
      { id: "list-open-conversation" },
      { id: "list-toggle-selection" },
      { id: "list-select-all" },
      { id: "list-clear-selection" },
      { id: "list-labels" },
    ],
    title: "Conversations",
  },
  {
    items: [
      { id: "detail-next-conversation" },
      { id: "detail-previous-conversation" },
      { id: "detail-reply" },
      { id: "detail-reply-all" },
      { id: "detail-forward" },
      { id: "detail-back" },
    ],
    title: "Message",
  },
  {
    items: [
      {
        context: "List and detail, returns to Inbox from Done",
        equivalent: "detail-done",
        id: "list-done",
      },
      {
        context: "List and detail",
        equivalent: "detail-important",
        id: "list-important",
      },
      {
        context: "When available for the conversation",
        equivalent: "detail-trash",
        id: "list-trash",
      },
      {
        context: "When available for the conversation",
        equivalent: "detail-spam",
        id: "list-spam",
      },
      {
        context: "List and detail",
        equivalent: "detail-mark-read",
        id: "list-mark-read",
      },
      {
        context: "List and detail",
        equivalent: "detail-mark-unread",
        id: "list-mark-unread",
      },
    ],
    title: "Mail actions",
  },
];

const shortcutById = new Map(
  KEYBOARD_SHORTCUTS.map((shortcut) => [shortcut.id, shortcut])
);

const getShortcutById = (id: KeyboardShortcutId): KeyboardShortcut => {
  const shortcut = shortcutById.get(id);
  if (!shortcut) {
    throw new Error(`Missing keyboard shortcut: ${id}`);
  }
  return shortcut;
};

const ShortcutKeys = ({
  shortcut,
  unavailable,
}: {
  shortcut: KeyboardShortcut;
  unavailable: boolean;
}) => {
  const format = useFormatForDisplay();
  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  const activeBindings = getShortcutDisplay(
    shortcut,
    format,
    characterShortcutsEnabled
  );
  if (activeBindings.length === 0) {
    return (
      <span className="text-caption text-muted-fg">Off in Preferences</span>
    );
  }
  if (unavailable) {
    return <span className="text-caption text-muted-fg">Unavailable here</span>;
  }
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {activeBindings.map((binding, bindingIndex, bindings) => {
        const bindingKey = binding.join("-");

        return (
          <div
            className="flex items-center gap-1"
            key={`${shortcut.id}-${bindingKey}`}
          >
            {binding.map((key, keyIndex) => (
              <span
                className="flex items-center gap-1"
                key={`${shortcut.id}-${bindingKey}-${key}`}
              >
                {keyIndex > 0 && (
                  <span className="text-micro text-muted-fg">
                    <span aria-hidden>→</span>
                    <span className="sr-only">then</span>
                  </span>
                )}
                <Kbd>{key}</Kbd>
              </span>
            ))}
            {bindingIndex < bindings.length - 1 && (
              <span className="text-micro text-muted-fg">or</span>
            )}
          </div>
        );
      })}
    </div>
  );
};

const ShortcutRow = ({
  commands,
  item,
}: {
  commands: readonly AppCommand[] | undefined;
  item: ShortcutViewItem;
}) => {
  const shortcut = getShortcutById(item.id);
  const matching = commands?.filter(
    ({ shortcutId }) =>
      shortcutId === item.id ||
      (item.equivalent !== undefined && shortcutId === item.equivalent)
  );
  const unavailable = matching?.find(
    (command) => command.state === "unavailable" && command.fallback !== true
  );
  const reason =
    matching?.some(
      ({ state, fallback }) =>
        state === "available" &&
        (fallback !== true || unavailable === undefined)
    ) === true
      ? undefined
      : ((unavailable?.state === "unavailable"
          ? unavailable.reason
          : undefined) ??
        (commands !== undefined && item.equivalent !== undefined
          ? "This action is unavailable in the current view."
          : undefined));
  const context =
    reason ??
    item.context ??
    shortcut.description ??
    (shortcut.status === "coming-soon" ? "Coming soon" : null);

  return (
    <div className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-4 sm:px-6">
      <div className="min-w-0">
        <p
          className={cn("truncate text-body-sm font-normal text-fg", {
            "text-muted-fg": shortcut.status === "coming-soon",
          })}
        >
          {item.label ?? shortcut.label}
        </p>
        {context !== null && context !== "" ? (
          <p className="mt-0.5 text-caption/5 text-muted-fg">{context}</p>
        ) : null}
      </div>
      <ShortcutKeys shortcut={shortcut} unavailable={reason !== undefined} />
    </div>
  );
};

export const KeyboardShortcutsDialog = ({
  commands,
  onOpenChange,
  open,
}: KeyboardShortcutsDialogProps) => (
  <FullPageDialog onOpenChange={onOpenChange} open={open}>
    <FullPageDialogContent>
      <FullPageDialogHeader>
        <IconButtonTooltip label="Close keyboard shortcuts">
          <FullPageDialogClose aria-label="Close keyboard shortcuts">
            <Icon aria-hidden icon={Cancel01Icon} />
          </FullPageDialogClose>
        </IconButtonTooltip>
        <div className="min-w-0">
          <FullPageDialogTitle>Keyboard shortcuts</FullPageDialogTitle>
        </div>
      </FullPageDialogHeader>

      <FullPageDialogBody
        // oxlint-disable-next-line shadcn/no-restyle -- Shortcuts body keeps its content padding.
        className="px-4 py-5 sm:px-6"
      >
        <div className="mx-auto w-full max-w-4xl columns-1 gap-4 lg:columns-2">
          {SHORTCUT_VIEW_SECTIONS.map((section) => (
            <section
              className="mb-4 break-inside-avoid space-y-2"
              key={section.title}
            >
              <h2 className="px-1 text-body font-normal text-fg">
                {section.title}
              </h2>
              <SettingsCard>
                {section.items
                  .filter(
                    (item) =>
                      mailFeatures.deferredDelivery || item.id !== "go-later"
                  )
                  .map((item) => (
                    <ShortcutRow
                      commands={commands}
                      item={item}
                      key={`${section.title}-${item.id}`}
                    />
                  ))}
              </SettingsCard>
            </section>
          ))}
        </div>
      </FullPageDialogBody>
    </FullPageDialogContent>
  </FullPageDialog>
);
