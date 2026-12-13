"use client";

import { RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers";
import { Cursor } from "@dnd-kit/dom";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import {
  ArrowDown01Icon,
  Cancel01Icon,
  GripVerticalIcon,
} from "@hugeicons/core-free-icons";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { ColorSwatch } from "@quieter/ui/color-swatch";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { reorderAnimation } from "@quieter/ui/reorder-motion";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { SettingsCard } from "@quieter/ui/settings-layout";
import { Text } from "@quieter/ui/text";
import { useRef } from "react";
import type { ReactNode } from "react";

import {
  SIDEBAR_SECTIONS,
  groupSidebarEntries,
  orderSidebarEntries,
} from "../domain/sidebar-preferences";
import type {
  SidebarEntry,
  SidebarPreferences,
  SidebarSection,
} from "../domain/sidebar-preferences";

// The More heading is a drop target between the two sets of entries.
type SidebarDragData = { group: string; ids: readonly (string | null)[] };
type SidebarMove = {
  group: string;
  ids: readonly string[];
  moreEntry?: { id: string; nested: boolean };
};

const verticalAxis = [RestrictToVerticalAxis];

const SidebarSortEntry = ({
  entry,
  group,
  ids,
  index,
  children,
  nested,
  trailing,
}: {
  entry: SidebarEntry | null;
  group: string;
  ids: readonly (string | null)[];
  index: number;
  children?: ReactNode;
  nested?: boolean;
  trailing?: ReactNode;
}) => {
  const section = group === SIDEBAR_SECTIONS;
  const enabled = ids.length > 1;
  const { handleRef, isDragSource, ref, sortable, targetRef } =
    useSortable<SidebarDragData>({
      accept: group,
      data: { group, ids },
      disabled: enabled ? { draggable: entry === null } : true,
      group,
      id: JSON.stringify([group, entry?.id ?? null]),
      index,
      modifiers: verticalAxis,
      transition: reorderAnimation,
      type: group,
    });
  // While dragging, the row moves optimistically, so its inset follows the
  // projected slot relative to More instead of the slot it was rendered in.
  const moreIndex = isDragSource ? ids.toSpliced(index, 1).indexOf(null) : -1;
  const isNested =
    moreIndex === -1 ? nested === true : sortable.index > moreIndex;

  if (entry === null) {
    return (
      <div ref={enabled ? ref : undefined}>
        {/* Mirrors the dropdown and select separator treatment. */}
        <div aria-hidden className="mx-2 my-1.5 h-px bg-fg/10" />
        <div className="flex min-h-9.5 items-center gap-2 px-2">
          {/* The drag library annotates the handle even for a drop-only row. */}
          <span
            aria-hidden
            className="flex size-6 shrink-0 items-center justify-center"
            ref={handleRef}
            tabIndex={-1}
          >
            <Icon icon={ArrowDown01Icon} tone="muted" />
          </span>
          <Text as="span" className="flex-1" size="sm">
            More
          </Text>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn({ "space-y-1.5": section })}
      ref={enabled ? ref : undefined}
    >
      <div
        className={cn("flex min-w-0 items-center gap-2", {
          "ps-2": !section && !isNested,
          "ps-5": isNested,
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Only the More inset should ease while the row crosses levels.
          "py-1.25 pe-2 transition-[padding-inline-start] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none":
            !section,
        })}
        ref={enabled && section ? targetRef : undefined}
      >
        {enabled ? (
          <IconButtonTooltip label={`Reorder ${entry.label}`}>
            <Button
              aria-label={`Reorder ${entry.label}`}
              className="shrink-0 touch-none"
              ref={handleRef}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <Icon aria-hidden icon={GripVerticalIcon} tone="muted" />
            </Button>
          </IconButtonTooltip>
        ) : (
          <div aria-hidden className="size-6 shrink-0" />
        )}
        {entry.icon !== undefined && (
          <Icon aria-hidden icon={entry.icon} tone="muted" />
        )}
        {entry.color !== undefined && (
          <ColorSwatch
            color={
              entry.color?.startsWith("#") === true
                ? entry.color
                : `var(--q-${entry.color ?? "gray"})`
            }
          />
        )}
        <Text
          as={section ? "h3" : "span"}
          className="min-w-0 flex-1"
          size="sm"
          truncate
          weight={section ? "medium" : "normal"}
        >
          {entry.label}
        </Text>
        {trailing}
      </div>
      {children}
    </div>
  );
};

const countOptions = [
  { label: "Show count", value: "show" },
  { label: "Hide count", value: "hide" },
];

const SidebarCountSelect = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: "show" | "hide";
  onChange: (enabled: boolean) => void;
}) => (
  <Select
    items={countOptions}
    onValueChange={(next) => {
      if (next === "show" || next === "hide") {
        onChange(next === "show");
      }
    }}
    value={value}
  >
    <SelectTrigger aria-label={label} size="sm" variant="ghost">
      <SelectValue />
    </SelectTrigger>
    <SelectContent align="end" size="compact">
      {countOptions.map((option) => (
        <SelectItem key={option.value} value={option.value}>
          {option.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

export const SidebarCustomizeDialog = ({
  open,
  onOpenChange,
  sections,
  preferences,
  onMove,
  onSetCounts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sections: readonly SidebarSection[];
  preferences: SidebarPreferences;
  onMove: (move: SidebarMove) => void;
  onSetCounts?: (ids: readonly string[], enabled: boolean) => void;
}) => {
  const dragState = useRef<{ active: boolean; cancelEvent?: Event }>({
    active: false,
  });
  const { countEntries, order } = preferences;
  const orderedSections = orderSidebarEntries(
    sections,
    order[SIDEBAR_SECTIONS]
  );
  const sectionIds = orderedSections.map((section) => section.id);

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (
          !next &&
          details.reason === "escape-key" &&
          (dragState.current.active ||
            dragState.current.cancelEvent === details.event)
        ) {
          details.cancel();
          return;
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[85dvh] flex-col">
        <DialogHeader className="mx-1 mt-1">
          <div className="flex items-center justify-between gap-3">
            <DialogTitle>Customize sidebar</DialogTitle>
            <IconButtonTooltip label="Close">
              <DialogClose aria-label="Close">
                <Icon aria-hidden icon={Cancel01Icon} />
              </DialogClose>
            </IconButtonTooltip>
          </div>
        </DialogHeader>
        <DialogBody className="mx-1 mb-1 overflow-y-auto">
          <DragDropProvider<SidebarDragData>
            plugins={(defaults) =>
              defaults.filter((plugin) => plugin !== Cursor)
            }
            onDragStart={() => {
              dragState.current = { active: true };
            }}
            onDragEnd={(event) => {
              dragState.current = {
                active: false,
                cancelEvent: event.canceled ? event.nativeEvent : undefined,
              };
              const { source } = event.operation;
              if (event.canceled || !isSortable(source)) {
                return;
              }
              const { ids, group } = source.data;
              const { initialIndex, index } = source;
              const id = ids[initialIndex];
              if (
                id === undefined ||
                id === null ||
                initialIndex === index ||
                index >= ids.length
              ) {
                return;
              }
              const next = ids.toSpliced(initialIndex, 1);
              next.splice(index, 0, id);
              const moreIndex = next.indexOf(null);
              onMove({
                group,
                ids: next.filter((entry) => entry !== null),
                moreEntry:
                  moreIndex === -1
                    ? undefined
                    : { id, nested: index > moreIndex },
              });
            }}
          >
            <div className="space-y-4">
              {orderedSections.map((section, index) => {
                if (!section.group) {
                  return (
                    <SidebarSortEntry
                      key={section.id}
                      entry={section}
                      group={SIDEBAR_SECTIONS}
                      ids={sectionIds}
                      index={index}
                    />
                  );
                }
                const { items: entries, layout, orderKey } = section.group;
                const { primary, secondary } = groupSidebarEntries(
                  entries,
                  layout
                );
                const items = [...primary, null, ...secondary];
                const ids = items.map((item) => item?.id ?? null);
                return (
                  <SidebarSortEntry
                    key={section.id}
                    entry={section}
                    group={SIDEBAR_SECTIONS}
                    ids={sectionIds}
                    index={index}
                  >
                    <SettingsCard>
                      <div className="p-1.5">
                        {items.map((item, itemIndex) => (
                          <SidebarSortEntry
                            key={JSON.stringify(item?.id ?? null)}
                            entry={item}
                            group={orderKey}
                            ids={ids}
                            index={itemIndex}
                            nested={itemIndex > primary.length}
                            trailing={
                              item?.countable === true &&
                              onSetCounts !== undefined && (
                                <SidebarCountSelect
                                  label={`Count for ${item.label}`}
                                  onChange={(enabled) => {
                                    onSetCounts([item.id], enabled);
                                  }}
                                  value={
                                    countEntries.includes(item.id)
                                      ? "show"
                                      : "hide"
                                  }
                                />
                              )
                            }
                          />
                        ))}
                      </div>
                    </SettingsCard>
                  </SidebarSortEntry>
                );
              })}
            </div>
          </DragDropProvider>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
};
