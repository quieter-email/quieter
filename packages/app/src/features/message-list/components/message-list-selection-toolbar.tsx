"use client";

import {
  Add01Icon,
  Cancel01Icon,
  MoreHorizontalIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons";
import { MailboxLabelSwatch } from "@quieter/app/features/message-labels/components/mailbox-label-swatch";
import { MessageLabelsMenu } from "@quieter/app/features/message-labels/components/message-labels-menu";
import type {
  MessageListBulkAction,
  MessageListBulkLabels,
  MessageListMatchingLabels,
} from "@quieter/app/features/message-list/components/message-list-types";
import { getUserLabels } from "@quieter/app/features/message-search/state/message-list-search-state";
import { getAppPresenceMotion } from "@quieter/app/features/motion/app-motion";
import {
  getLabelsQueryKey,
  labelsQueryOptions,
} from "@quieter/app/lib/mail/labels-query";
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSubmenu,
  DropdownMenuSubmenuContent,
  DropdownMenuSubmenuTrigger,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Surface } from "@quieter/ui/surface";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AnimatePresence,
  LazyMotion,
  domAnimation,
  m,
  useReducedMotion,
} from "motion/react";
import type { ReactNode } from "react";

/** Promoted actions that get their own button once the list is wide enough. */
const INLINE_ACTION_LIMIT = 3;

/**
 * Floats the selection tray over the bottom of the list panel. The search
 * header stays in place, so the tray rises from and sinks back into the edge.
 */
export const MessageListSelectionTray = ({
  children,
}: {
  children: ReactNode | null;
}) => {
  const reducedMotion = useReducedMotion();
  const presence = getAppPresenceMotion({ distance: 8, reducedMotion });

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-2 @sm:px-4">
      <LazyMotion features={domAnimation}>
        <AnimatePresence>
          {children === null ? null : (
            <m.div
              animate={presence.animate}
              className="pointer-events-auto max-w-full min-w-0"
              exit={{ ...presence.initial, pointerEvents: "none" }}
              initial={presence.initial}
              key="selection"
              transition={presence.transition}
            >
              {children}
            </m.div>
          )}
        </AnimatePresence>
      </LazyMotion>
    </div>
  );
};

const MessageListBulkActionButton = ({
  action,
  disabled,
}: {
  action: MessageListBulkAction;
  disabled: boolean;
}) => (
  <IconButtonTooltip label={action.label}>
    <Button
      chrome="toolbar"
      aria-label={action.label}
      disabled={disabled}
      onClick={() => {
        void action.onSelect?.();
      }}
      size="icon"
      type="button"
      variant={action.destructive === true ? "destructive" : "ghost"}
    >
      <Icon aria-hidden icon={action.icon} />
    </Button>
  </IconButtonTooltip>
);

const MessageListBulkLabelsTrigger = ({
  disabled,
  tooltipLabel = "Labels",
}: {
  disabled: boolean;
  tooltipLabel?: string;
}) => (
  <IconButtonTooltip label={tooltipLabel}>
    <DropdownMenuTrigger
      aria-label="Modify labels"
      render={<Button chrome="toolbar" size="icon" variant="ghost" />}
      disabled={disabled}
      type="button"
    >
      <Icon aria-hidden icon={Tag01Icon} />
    </DropdownMenuTrigger>
  </IconButtonTooltip>
);

const MessageListMatchingLabelsMenu = ({
  disabled,
  labels,
}: {
  disabled: boolean;
  labels: MessageListMatchingLabels;
}) => {
  const queryClient = useQueryClient();
  const cachedLabels = queryClient.getQueryData<MailboxLabel[]>(
    getLabelsQueryKey(labels.mailboxId)
  );
  const {
    data: queriedLabels,
    error: labelsError,
    isError,
    isPaused,
    isPending: areLabelsPending,
  } = useQuery(
    labelsQueryOptions(
      labels.mailboxId,
      labels.open && labels.disabledReason === undefined
    )
  );
  const resolvedLabels = queriedLabels ?? labels.labels ?? cachedLabels;
  const userLabels =
    resolvedLabels === undefined ? undefined : getUserLabels(resolvedLabels);
  const isTriggerDisabled =
    disabled ||
    labels.isPending === true ||
    labels.disabledReason !== undefined;
  const changes = [
    { icon: Add01Icon, kind: "add-labels", label: "Add label" },
    { icon: Cancel01Icon, kind: "remove-labels", label: "Remove label" },
  ] as const;

  return (
    <DropdownMenu
      onOpenChange={(nextOpen) => {
        labels.onOpenChange(isTriggerDisabled ? false : nextOpen);
      }}
      open={!isTriggerDisabled && labels.open}
    >
      <MessageListBulkLabelsTrigger
        disabled={isTriggerDisabled}
        tooltipLabel={labels.disabledReason ?? "Labels"}
      />

      <DropdownMenuContent align="end" side="top">
        <p className="px-2.5 py-1 text-caption text-muted-fg">
          Applies to all matching messages
        </p>
        {resolvedLabels === undefined && isError && (
          <p className="px-2.5 py-2 text-body text-destructive">
            {labelsError?.message ?? "Could not load labels."}
          </p>
        )}
        {resolvedLabels === undefined && !isError && areLabelsPending && (
          <p className="px-2.5 py-2 text-body text-muted-fg">
            {isPaused ? "Waiting for a connection…" : "Loading labels…"}
          </p>
        )}
        {userLabels?.length === 0 && (
          <p className="px-2.5 py-2 text-body text-muted-fg">
            No custom labels.
          </p>
        )}
        {userLabels !== undefined &&
          userLabels.length > 0 &&
          changes.map((change) => (
            <DropdownMenuSubmenu key={change.kind}>
              <DropdownMenuSubmenuTrigger disabled={isTriggerDisabled}>
                <span className="flex min-w-0 items-center gap-2">
                  <Icon aria-hidden icon={change.icon} />
                  <span className="truncate">{change.label}</span>
                </span>
              </DropdownMenuSubmenuTrigger>
              <DropdownMenuSubmenuContent className="max-h-72">
                {userLabels.map((label) => (
                  <DropdownMenuItem
                    disabled={isTriggerDisabled}
                    key={label.id}
                    onSelect={() => {
                      if (isTriggerDisabled) {
                        return;
                      }
                      labels.onApply({ kind: change.kind, labelId: label.id });
                    }}
                  >
                    <MailboxLabelSwatch color={label.color} />
                    <span className="min-w-0 truncate">{label.name}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubmenuContent>
            </DropdownMenuSubmenu>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const MessageListBulkActionsMenu = ({
  actions,
  disabled,
}: {
  actions: readonly MessageListBulkAction[];
  disabled: boolean;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger
      render={<Button chrome="toolbar" variant="outline" />}
      disabled={disabled}
      type="button"
    >
      <Icon aria-hidden icon={MoreHorizontalIcon} />
      <span>Actions</span>
    </DropdownMenuTrigger>

    <DropdownMenuContent align="center" className="max-w-72" side="top">
      {actions.map((action) => (
        <DropdownMenuItem
          disabled={disabled || action.disabled === true}
          key={action.id}
          onSelect={() => {
            void action.onSelect?.();
          }}
          tone={action.destructive === true ? "destructive" : undefined}
        >
          <Icon aria-hidden icon={action.icon} />
          {action.disabled === true && action.disabledReason !== undefined ? (
            <span className="flex min-w-0 flex-col">
              <span>{action.label}</span>
              <span className="text-caption text-muted-fg">
                {action.disabledReason}
              </span>
            </span>
          ) : (
            <span>{action.label}</span>
          )}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

export const MessageListSelectionToolbar = ({
  actions,
  areTargetsReady,
  allSelected,
  disabled,
  indeterminate,
  itemLabelPlural,
  labels,
  matchingLabels,
  matchingScope,
  onClearSelection,
  onToggleAll,
  pending,
  selectedCount,
  selectionDetail,
}: {
  actions: readonly MessageListBulkAction[];
  areTargetsReady: boolean;
  allSelected: boolean;
  disabled: boolean;
  indeterminate: boolean;
  itemLabelPlural: string;
  labels: MessageListBulkLabels | null;
  matchingLabels: MessageListMatchingLabels | null;
  matchingScope: string | null;
  onClearSelection: () => void;
  onToggleAll: (selected: boolean) => void;
  pending: boolean;
  selectedCount: number;
  selectionDetail?: string | null;
}) => {
  const inlineActions = actions
    .filter((action) => action.promoted === true)
    .slice(0, INLINE_ACTION_LIMIT);
  const actionsDisabled = disabled || !areTargetsReady || selectedCount === 0;
  const hasEnabledActions = actions.some((action) => action.disabled !== true);
  const detail =
    matchingScope ??
    actions.find((action) => action.disabledReason !== undefined)
      ?.disabledReason ??
    selectionDetail ??
    undefined;

  return (
    <section aria-label={`Selected ${itemLabelPlural}`} data-selection-tray="">
      <Surface variant="floating">
        <div className="flex min-w-0 items-center gap-2.5 ps-2 pe-1.5">
          <IconButtonTooltip
            label={allSelected ? "Clear selection" : "Select all"}
          >
            <Checkbox
              aria-label={
                allSelected
                  ? `Clear selected ${itemLabelPlural}`
                  : `Select all loaded ${itemLabelPlural}`
              }
              checked={allSelected}
              disabled={disabled}
              indeterminate={indeterminate}
              onCheckedChange={(checked) => {
                onToggleAll(checked);
              }}
            >
              <CheckboxIndicator />
            </Checkbox>
          </IconButtonTooltip>

          <div className="min-w-0">
            <p className="truncate text-body-sm font-medium text-fg tabular-nums">
              {matchingScope === null
                ? `${selectedCount} selected`
                : "All matching"}
            </p>
            {detail !== undefined && (
              <output className="block truncate text-caption text-muted-fg">
                {detail}
              </output>
            )}
          </div>
        </div>

        {inlineActions.map((action, index) => (
          <span
            className={cn("hidden", {
              "@md:contents": index < 2,
              "@xl:contents": index >= 2,
            })}
            key={action.id}
          >
            <MessageListBulkActionButton
              action={action}
              disabled={actionsDisabled || action.disabled === true}
            />
          </span>
        ))}

        {matchingLabels === null ? (
          labels !== null && (
            <MessageLabelsMenu
              {...labels}
              trigger={
                <MessageListBulkLabelsTrigger disabled={actionsDisabled} />
              }
            />
          )
        ) : (
          <MessageListMatchingLabelsMenu
            disabled={actionsDisabled}
            labels={matchingLabels}
          />
        )}

        {actions.length > 0 && (
          <MessageListBulkActionsMenu
            actions={actions}
            disabled={actionsDisabled || !hasEnabledActions}
          />
        )}

        <div aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-fg/10" />

        <IconButtonTooltip label="Clear selection">
          <Button
            chrome="toolbar"
            aria-label="Clear selection"
            disabled={disabled}
            onClick={onClearSelection}
            size="icon"
            type="button"
            variant="ghost"
          >
            <Icon aria-hidden icon={Cancel01Icon} />
          </Button>
        </IconButtonTooltip>

        {pending && (
          <output aria-live="polite" className="sr-only">
            Updating selected {itemLabelPlural}…
          </output>
        )}
      </Surface>
    </section>
  );
};
