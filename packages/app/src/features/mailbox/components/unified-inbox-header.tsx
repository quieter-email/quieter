"use client";

import {
  ArrowDown01Icon,
  InboxIcon,
  PaintBoardIcon,
} from "@hugeicons/core-free-icons";
import { defaultMailboxColor } from "@quieter/app/features/mailbox/domain/unified-inbox";
import type {
  UnifiedInboxMailbox,
  UnifiedInboxPreferences,
} from "@quieter/app/features/mailbox/domain/unified-inbox";
import { MailboxColorPicker } from "@quieter/app/features/message-labels/components/mailbox-color-picker";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { ColorSwatch } from "@quieter/ui/color-swatch";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@quieter/ui/tooltip";
import { useRef, useState } from "react";

const maxSwatches = 10;

export const UnifiedInboxHeader = ({
  mailboxes,
  onChangeSelection,
  onSetColor,
  preferences,
  selectedMailboxes,
}: {
  mailboxes: UnifiedInboxMailbox[];
  onChangeSelection: (excludedIds: string[]) => void;
  onSetColor: (mailboxId: string, color: MailboxLabelColor) => void;
  preferences: UnifiedInboxPreferences;
  selectedMailboxes: UnifiedInboxMailbox[];
}) => {
  const [open, setOpen] = useState(false);
  const [editingColors, setEditingColors] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const count = selectedMailboxes.length;
  const allSelected = count === mailboxes.length;
  const visibleSwatches =
    mailboxes.length > maxSwatches ? Math.min(count, 6) : count;
  const { colors, excludedIds } = preferences;
  let summary = `${count} of ${mailboxes.length} inboxes`;
  if (allSelected) {
    summary = count === 1 ? "1 inbox" : `All ${count} inboxes`;
  } else if (count === 0) {
    summary = "No inboxes selected";
  }

  if (mailboxes.length === 0) {
    return null;
  }

  return (
    <Collapsible
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          open &&
          !event.defaultPrevented &&
          event.target instanceof Node &&
          event.currentTarget.contains(event.target)
        ) {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          setEditingColors(false);
        }
      }}
      open={open}
    >
      <div className="flex items-center justify-between gap-2">
        <CollapsibleTrigger
          render={<Button ref={trigger} size="sm" variant="ghost" />}
        >
          <Icon icon={InboxIcon} />
          {summary}
          <Icon
            className={open ? "rotate-180" : undefined}
            icon={ArrowDown01Icon}
          />
        </CollapsibleTrigger>
        {open ? (
          <Button
            disabled={allSelected}
            onClick={() => {
              const availableIds = new Set(
                mailboxes.map((mailbox) => mailbox.id)
              );
              onChangeSelection(
                excludedIds.filter((id) => !availableIds.has(id))
              );
              trigger.current?.focus();
            }}
            size="xs"
            variant="ghost"
          >
            Show all
          </Button>
        ) : (
          <div className="hidden min-w-0 items-center gap-0.5 pr-2 duration-(--app-motion-duration-enter) motion-safe:transition-opacity @min-[18rem]:flex @xs:gap-1 motion-safe:starting:opacity-0">
            {selectedMailboxes.slice(0, visibleSwatches).map((mailbox) => {
              const color =
                colors[mailbox.id] ?? defaultMailboxColor(mailbox.id);
              return (
                <IconButtonTooltip
                  key={mailbox.id}
                  label={mailbox.emailAddress}
                >
                  <ColorSwatch
                    color={color.startsWith("#") ? color : `var(--q-${color})`}
                    shape="square"
                    size="sm"
                  />
                </IconButtonTooltip>
              );
            })}
            {count > visibleSwatches && (
              <span className="text-caption text-muted-fg">
                +{count - visibleSwatches}
              </span>
            )}
          </div>
        )}
      </div>
      <CollapsiblePanel keepMounted={false}>
        <div className="mt-1 grid max-h-[min(40dvh,18rem)] grid-cols-2 gap-x-3 overflow-y-auto overscroll-contain px-2.5 @2xl:grid-cols-3">
          {mailboxes.map((mailbox) => {
            const { id, emailAddress } = mailbox;
            const name = mailbox.displayName?.trim() || emailAddress;
            const label =
              name === emailAddress ? emailAddress : `${name}, ${emailAddress}`;
            const color = colors[id] ?? defaultMailboxColor(id);
            const checked = !excludedIds.includes(id);
            return editingColors ? (
              <div
                className="flex h-9 min-w-0 items-center gap-2 duration-(--app-motion-duration-enter) motion-safe:transition-opacity motion-safe:starting:opacity-0"
                key={id}
              >
                <MailboxColorPicker
                  label={`Color for ${label}`}
                  onChange={(next) => {
                    onSetColor(id, next);
                  }}
                  showPresets
                  value={color}
                />
                <span className="truncate text-body-sm" title={label}>
                  {name}
                </span>
              </div>
            ) : (
              <Tooltip key={id}>
                <TooltipTrigger render={<div />} className="min-w-0">
                  <label
                    htmlFor={`unified-inbox-${id}`}
                    className="flex h-9 min-w-0 items-center gap-2 text-body-sm text-muted-fg select-none hover:text-fg has-aria-checked:text-fg motion-safe:transition-opacity motion-safe:starting:opacity-0"
                  >
                    <Checkbox
                      id={`unified-inbox-${id}`}
                      aria-label={`Show ${label}`}
                      checked={checked}
                      onCheckedChange={(include) => {
                        onChangeSelection(
                          include
                            ? excludedIds.filter((value) => value !== id)
                            : [...excludedIds, id]
                        );
                      }}
                    >
                      <CheckboxIndicator />
                    </Checkbox>
                    <ColorSwatch
                      color={
                        color.startsWith("#") ? color : `var(--q-${color})`
                      }
                      shape="square"
                      size="sm"
                    />
                    <span className="truncate">{name}</span>
                  </label>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
        <div className="mt-1 border-b border-border pb-1">
          <Button
            onClick={() => {
              setEditingColors(!editingColors);
            }}
            size="xs"
            variant="ghost"
          >
            <Icon icon={PaintBoardIcon} />
            {editingColors ? "Back to inboxes" : "Edit inbox colors"}
          </Button>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
};
