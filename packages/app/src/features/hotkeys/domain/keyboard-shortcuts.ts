import { formatForDisplay, parseHotkey } from "@tanstack/hotkeys";
import type {
  HotkeySequence,
  RegisterableHotkey,
  RegisterableHotkeyChord,
} from "@tanstack/hotkeys";

export type KeyboardShortcutCategory =
  | "Global"
  | "Navigation"
  | "Message list"
  | "Message detail"
  | "Compose";

type KeyboardShortcutBase = {
  category: KeyboardShortcutCategory;
  description?: string;
  id: string;
  label: string;
  scope: "global" | "mailbox" | "message-list" | "message-detail" | "compose";
  status?: "active" | "coming-soon";
};

export type KeyboardShortcut =
  | (KeyboardShortcutBase & {
      keys: readonly RegisterableHotkeyChord[];
      sequence?: never;
    })
  | (KeyboardShortcutBase & {
      keys?: never;
      sequence: HotkeySequence;
    });

export const KEYBOARD_SHORTCUT_CATEGORIES = [
  "Global",
  "Navigation",
  "Message list",
  "Message detail",
  "Compose",
] as const satisfies readonly KeyboardShortcutCategory[];

export const KEYBOARD_SHORTCUTS = [
  {
    category: "Global",
    description:
      "Available in Mail and Calendar while typing. Mail search keeps its own shortcut.",
    id: "show-command-palette",
    keys: ["Mod+Shift+K"],
    label: "Show commands",
    scope: "mailbox",
  },
  {
    category: "Global",
    id: "show-keyboard-shortcuts",
    keys: [{ key: "/", shift: true }],
    label: "Show keyboard shortcuts",
    scope: "global",
  },
  {
    category: "Global",
    id: "compose",
    keys: ["C"],
    label: "Compose",
    scope: "mailbox",
  },
  {
    category: "Global",
    id: "focus-search",
    keys: ["Mod+K"],
    label: "Focus search",
    scope: "mailbox",
  },
  {
    category: "Global",
    description: "Works while the last change can still be undone.",
    id: "undo-mail-action",
    keys: ["Mod+Z"],
    label: "Undo last mail action",
    scope: "mailbox",
  },
  {
    category: "Navigation",
    id: "go-inbox",
    label: "Go to Inbox",
    scope: "mailbox",
    sequence: ["G", "I"],
  },
  {
    category: "Navigation",
    id: "go-sent",
    label: "Go to Sent",
    scope: "mailbox",
    sequence: ["G", "T"],
  },
  {
    category: "Navigation",
    id: "go-drafts",
    label: "Go to Drafts",
    scope: "mailbox",
    sequence: ["G", "D"],
  },
  {
    category: "Navigation",
    id: "go-unread",
    label: "Go to Unread",
    scope: "mailbox",
    sequence: ["G", "U"],
  },
  {
    category: "Navigation",
    id: "go-spam",
    label: "Go to Spam",
    scope: "mailbox",
    sequence: ["G", "S"],
  },
  {
    category: "Navigation",
    id: "go-trash",
    label: "Go to Trash",
    scope: "mailbox",
    sequence: ["G", "R"],
  },
  {
    category: "Navigation",
    id: "go-important",
    label: "Go to Important",
    scope: "mailbox",
    sequence: ["G", "M"],
  },
  {
    category: "Navigation",
    id: "go-done",
    label: "Go to Done",
    scope: "mailbox",
    sequence: ["G", "E"],
  },
  {
    category: "Navigation",
    id: "go-later",
    label: "Go to Later",
    scope: "mailbox",
    sequence: ["G", "L"],
  },
  {
    category: "Message list",
    id: "list-next-conversation",
    keys: ["J"],
    label: "Next conversation",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-previous-conversation",
    keys: ["K"],
    label: "Previous conversation",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-open-conversation",
    keys: ["O", "Enter"],
    label: "Open conversation",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-back",
    keys: ["U"],
    label: "Back to list",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-toggle-selection",
    keys: ["X"],
    label: "Toggle selection",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-select-all",
    keys: ["Mod+A"],
    label: "Select all loaded conversations",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-clear-selection",
    keys: ["Escape"],
    label: "Clear selection",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-done",
    keys: ["E"],
    label: "Mark Done",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-important",
    keys: ["I"],
    label: "Toggle important",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-trash",
    keys: ["Shift+3"],
    label: "Move to Trash",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-spam",
    keys: ["Shift+1"],
    label: "Mark as Spam",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-mark-read",
    keys: ["Shift+I"],
    label: "Mark as Read",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-mark-unread",
    keys: ["Shift+U"],
    label: "Mark as Unread",
    scope: "message-list",
  },
  {
    category: "Message list",
    id: "list-labels",
    keys: ["L"],
    label: "Modify labels",
    scope: "message-list",
  },
  {
    category: "Message detail",
    id: "detail-reply",
    keys: ["R"],
    label: "Reply",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-reply-all",
    keys: ["A"],
    label: "Reply all",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-forward",
    keys: ["F"],
    label: "Forward",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-next-conversation",
    keys: ["J"],
    label: "Next conversation",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-previous-conversation",
    keys: ["K"],
    label: "Previous conversation",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-done",
    keys: ["E"],
    label: "Mark Done",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-important",
    keys: ["I"],
    label: "Toggle important",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-trash",
    keys: ["Shift+3"],
    label: "Move to Trash",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-spam",
    keys: ["Shift+1"],
    label: "Mark as Spam",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-mark-read",
    keys: ["Shift+I"],
    label: "Mark as Read",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-mark-unread",
    keys: ["Shift+U"],
    label: "Mark as Unread",
    scope: "message-detail",
  },
  {
    category: "Message detail",
    id: "detail-back",
    keys: ["U"],
    label: "Back to list",
    scope: "message-detail",
  },
  {
    category: "Compose",
    id: "compose-send",
    keys: ["Mod+Enter"],
    label: "Send",
    scope: "compose",
  },
] as const satisfies readonly KeyboardShortcut[];

export type KeyboardShortcutId = (typeof KEYBOARD_SHORTCUTS)[number]["id"];

export const isCharacterShortcut = (hotkey: RegisterableHotkey) => {
  const parsed = parseHotkey(hotkey);
  const chords = Array.isArray(parsed) ? parsed : [parsed];
  return chords.some(
    ({ alt, ctrl, key, meta }) => key?.length === 1 && !alt && !ctrl && !meta
  );
};

export const getShortcutDisplay = (
  shortcut: KeyboardShortcut,
  platform?: "mac" | "windows" | "linux",
  characterShortcutsEnabled = true
): string[][] => {
  const bindings = shortcut.sequence
    ? [shortcut.sequence]
    : shortcut.keys.map((key) => [key]);
  return bindings
    .filter(
      (binding) =>
        characterShortcutsEnabled || !binding.some(isCharacterShortcut)
    )
    .map((binding) =>
      binding.map((hotkey) =>
        typeof hotkey === "object" &&
        hotkey.key === "/" &&
        hotkey.shift === true
          ? "?"
          : formatForDisplay(hotkey, { platform, separatorToken: "+" })
      )
    );
};
