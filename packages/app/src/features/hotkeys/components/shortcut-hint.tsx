"use client";

import {
  getShortcutDisplay,
  KEYBOARD_SHORTCUTS,
} from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import type { KeyboardShortcutId } from "@quieter/app/features/hotkeys/domain/keyboard-shortcuts";
import {
  useCharacterShortcutsEnabled,
  useShortcutHintsEnabled,
} from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { Kbd } from "@quieter/ui/kbd";
import { useFormatForDisplay } from "@tanstack/react-hotkeys";

export const ShortcutHint = ({
  className,
  shortcutId,
  variant = "hint",
}: {
  className?: string;
  shortcutId: KeyboardShortcutId;
  variant?: "hint" | "keycap";
}) => {
  const enabled = useShortcutHintsEnabled();
  const format = useFormatForDisplay();
  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  const shortcut = KEYBOARD_SHORTCUTS.find((item) => item.id === shortcutId);
  if (!enabled || shortcut === undefined) {
    return null;
  }

  const [binding] = getShortcutDisplay(
    shortcut,
    format,
    characterShortcutsEnabled
  );
  if (binding === undefined) {
    return null;
  }

  return (
    <Kbd aria-hidden className={className} size="sm" variant={variant}>
      {binding.join(" → ")}
    </Kbd>
  );
};
