"use client";

import { Clock01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";

type ConversationPlacementActionProps = {
  disabled: boolean;
  icon: IconSvgElement;
  label: string;
  buttonText?: string;
  onToggle: () => void;
  snooze?: { label: string; onOpen: () => void };
};

export const ConversationPlacementAction = ({
  buttonText,
  disabled,
  icon,
  label,
  onToggle,
  snooze,
}: ConversationPlacementActionProps) => (
  <>
    <IconButtonTooltip
      label={label}
      shortcut={!disabled && <ShortcutHint shortcutId="detail-done" />}
    >
      <Button
        aria-label={label}
        aria-keyshortcuts={snooze ? "ArrowDown" : undefined}
        chrome="toolbar"
        disabled={disabled}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (snooze && event.key === "ArrowDown") {
            event.preventDefault();
            snooze.onOpen();
          }
        }}
        size={buttonText === undefined ? "icon-sm" : "sm"}
        variant="ghost"
      >
        <Icon aria-hidden icon={icon} />
        {buttonText}
      </Button>
    </IconButtonTooltip>
    {snooze && (
      <IconButtonTooltip label={snooze.label}>
        <Button
          aria-label={snooze.label}
          disabled={disabled}
          onClick={() => {
            snooze.onOpen();
          }}
          chrome="toolbar"
          size="icon-sm"
          variant="ghost"
        >
          <Icon aria-hidden icon={Clock01Icon} />
        </Button>
      </IconButtonTooltip>
    )}
  </>
);
