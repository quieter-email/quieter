"use client";

import { LayoutRightIcon } from "@hugeicons/core-free-icons";
import type { NewReminderRequest } from "@quieter/app/features/reminders/reminders-panel";
import type { Reminder } from "@quieter/mail/reminders";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { WorkspaceHeaderActionSlot } from "@quieter/ui/workspace-section";
import { createContext, use } from "react";

export const AssistantSidebarContext = createContext<{
  mounted?: boolean;
  onOpen: (trigger: HTMLButtonElement) => void;
  onPreload?: () => void;
  onOpenReminders: (
    trigger?: HTMLButtonElement,
    mailboxId?: string,
    selection?:
      | { kind: "detail"; reminderId: string }
      | { kind: "edit"; reminder: Reminder }
  ) => Promise<void>;
  onCreateReminder: (input: NewReminderRequest) => Promise<void>;
  open: boolean;
  panelId: string;
} | null>(null);

export const AssistantSidebarTrigger = ({
  className,
  size = "icon",
  variant = "secondary",
}: {
  className?: string;
  size?: "icon" | "icon-sm";
  variant?: "secondary" | "ghost";
}) => {
  const sidebar = use(AssistantSidebarContext);
  if (!sidebar) {
    return null;
  }

  return (
    <WorkspaceHeaderActionSlot
      className={className}
      data-sidebar-open={sidebar.open}
      size={size}
      visible={!sidebar.open}
    >
      <IconButtonTooltip label="Expand assistant sidebar">
        <Button
          chrome="toolbar"
          aria-controls={
            sidebar.mounted === false ? undefined : sidebar.panelId
          }
          aria-expanded={sidebar.open}
          aria-label="Expand assistant sidebar"
          data-assistant-launcher
          focusRing="inset"
          onClick={(event) => {
            sidebar.onOpen(event.currentTarget);
          }}
          onFocus={() => {
            sidebar.onPreload?.();
          }}
          onMouseEnter={() => {
            sidebar.onPreload?.();
          }}
          size={size}
          type="button"
          variant={variant}
        >
          <Icon aria-hidden icon={LayoutRightIcon} />
        </Button>
      </IconButtonTooltip>
    </WorkspaceHeaderActionSlot>
  );
};
