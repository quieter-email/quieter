"use client";

import { ArrowDown01Icon, InboxIcon } from "@hugeicons/core-free-icons";
import type { UnifiedInboxMailbox } from "@quieter/app/features/mailbox/domain/unified-inbox";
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
import { reorderLayoutTransition } from "@quieter/ui/reorder-motion";
import { Tooltip, TooltipContent, TooltipTrigger } from "@quieter/ui/tooltip";
import { domMax, LazyMotion, m, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";

export const UnifiedInboxHeader = ({
  colors,
  excludedIds,
  mailboxes,
  onChangeSelection,
  selectedCount: count,
}: {
  colors: ReadonlyMap<string, MailboxLabelColor>;
  excludedIds: string[];
  mailboxes: UnifiedInboxMailbox[];
  onChangeSelection: (excludedIds: string[]) => void;
  selectedCount: number;
}) => {
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const allSelected = count === mailboxes.length;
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
      onOpenChange={setOpen}
      open={open}
    >
      <div className="flex items-center justify-between gap-2">
        <CollapsibleTrigger
          render={<Button ref={trigger} size="sm" variant="ghost" />}
        >
          <Icon icon={InboxIcon} />
          <span
            key={summary}
            className="inline-flex items-center gap-2 tabular-nums duration-(--app-motion-duration-feedback) motion-safe:transition-opacity motion-safe:starting:opacity-0"
          >
            {summary}
          </span>
          <LazyMotion features={domMax}>
            <m.span
              className="inline-flex"
              layout={reducedMotion === true ? false : "position"}
              transition={reorderLayoutTransition}
            >
              <Icon
                className={open ? "rotate-180" : undefined}
                icon={ArrowDown01Icon}
              />
            </m.span>
          </LazyMotion>
        </CollapsibleTrigger>
        <div
          inert={!open}
          className="transition duration-(--app-motion-duration-enter) ease-(--app-motion-ease-out) inert:opacity-0 motion-safe:inert:-translate-y-1 motion-reduce:transition-none"
        >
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
        </div>
      </div>
      <CollapsiblePanel keepMounted={false}>
        <div className="my-1 grid max-h-[min(40dvh,18rem)] grid-cols-2 gap-x-3 overflow-y-auto overscroll-contain px-2.5 @2xl:grid-cols-3">
          {mailboxes.map((mailbox) => {
            const { id, emailAddress } = mailbox;
            const name = mailbox.displayName?.trim() || emailAddress;
            const label =
              name === emailAddress ? emailAddress : `${name}, ${emailAddress}`;
            const color = colors.get(id);
            const checked = !excludedIds.includes(id);
            return (
              <Tooltip key={id}>
                <TooltipTrigger render={<div />} className="min-w-0">
                  <label
                    htmlFor={`unified-inbox-${id}`}
                    className="flex h-9 min-w-0 items-center gap-2 text-body-sm text-muted-fg select-none hover:text-fg has-aria-checked:text-fg motion-safe:transition-colors"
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
                    {color && (
                      <ColorSwatch
                        color={
                          color.startsWith("#") ? color : `var(--q-${color})`
                        }
                        shape="square"
                        size="sm"
                      />
                    )}
                    <span className="truncate">{name}</span>
                  </label>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
};
