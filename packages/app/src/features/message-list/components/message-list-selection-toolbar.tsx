"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  Cancel01Icon,
  MoreHorizontalIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import { MailboxLabelSwatch } from "@quieter/app/features/message-labels/components/mailbox-label-swatch";
import { MessageLabelsMenu } from "@quieter/app/features/message-labels/components/message-labels-menu";
import type {
  MessageListBulkAction,
  MessageListBulkLabels,
  MessageListMatchingLabels,
  MessageListSelectionScope,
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
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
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
const INLINE_ACTION_LIMIT = 4;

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
    <div className="pointer-events-none absolute inset-x-0 bottom-2.5 z-20 flex justify-center px-2 @sm:px-4">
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
  <IconButtonTooltip
    label={action.label}
    shortcut={
      !disabled && action.shortcutId !== undefined ? (
        <ShortcutHint shortcutId={action.shortcutId} />
      ) : undefined
    }
  >
    <Button
      chrome="toolbar"
      aria-label={action.label}
      disabled={disabled}
      onClick={() => {
        void action.onSelect?.();
      }}
      size="icon-sm"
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
  <IconButtonTooltip
    label={tooltipLabel}
    shortcut={!disabled && <ShortcutHint shortcutId="list-labels" />}
  >
    <DropdownMenuTrigger
      aria-label="Modify labels"
      render={<Button chrome="toolbar" size="icon-sm" variant="ghost" />}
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
  scope,
}: {
  actions: readonly MessageListBulkAction[];
  disabled: boolean;
  scope: MessageListSelectionScope | null;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger
      aria-label="Actions"
      render={<Button chrome="toolbar" size="sm" variant="ghost" />}
      disabled={disabled}
      type="button"
    >
      <span className="@md:hidden">
        <Icon aria-hidden icon={MoreHorizontalIcon} />
      </span>
      <span className="hidden @md:inline">Actions</span>
      <span className="hidden @md:inline">
        <Icon aria-hidden icon={ArrowDown01Icon} />
      </span>
    </DropdownMenuTrigger>

    <DropdownMenuContent align="center" className="max-w-72" side="top">
      {scope !== null && (
        <DropdownMenuItem
          disabled={scope.disabled || scope.unavailableReason !== null}
          onSelect={() => {
            scope.onSelectMatching();
          }}
        >
          <span className="flex flex-col">
            Select {scope.matchingLabel.toLowerCase()}
            <span className="text-caption text-muted-fg">
              {scope.unavailableReason ?? scope.matchingDescription}
            </span>
          </span>
        </DropdownMenuItem>
      )}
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
          {action.disabled !== true && action.shortcutId !== undefined && (
            <ShortcutHint className="ms-auto" shortcutId={action.shortcutId} />
          )}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

const MessageListSelectionScopeToggle = ({
  disabled,
  itemLabelPlural,
  scope,
}: {
  disabled: boolean;
  itemLabelPlural: string;
  scope: MessageListSelectionScope;
}) => {
  const matchingDisabled =
    disabled || scope.disabled || scope.unavailableReason !== null;
  // While the list refreshes, the loaded rows can briefly trail the picked set.
  const loadedSettled = scope.loadedCount >= scope.pickedCount;
  const pickedSummary = loadedSettled
    ? `${scope.pickedCount} of ${scope.loadedCount} loaded ${itemLabelPlural}`
    : `${scope.pickedCount} picked ${itemLabelPlural}, refreshing list`;
  return (
    <ToggleGroup
      aria-label="Selection scope"
      value={[scope.allMatching ? "matching" : "picked"]}
    >
      <IconButtonTooltip label={pickedSummary}>
        <Toggle
          aria-label={pickedSummary}
          disabled={disabled || scope.disabled}
          onClick={() => {
            if (scope.allMatching) {
              scope.onSelectPicked();
            }
          }}
          value="picked"
        >
          <span className="tabular-nums">
            {loadedSettled
              ? `${scope.pickedCount} of ${scope.loadedCount}`
              : `${scope.pickedCount} picked`}
          </span>
        </Toggle>
      </IconButtonTooltip>
      <IconButtonTooltip
        label={scope.unavailableReason ?? scope.matchingDescription}
      >
        <Toggle
          aria-label={scope.matchingDescription}
          disabled={matchingDisabled}
          onClick={() => {
            if (!scope.allMatching) {
              scope.onSelectMatching();
            }
          }}
          value="matching"
        >
          {scope.matchingLabel}
        </Toggle>
      </IconButtonTooltip>
    </ToggleGroup>
  );
};

export const MessageListSelectionToolbar = ({
  actions,
  areTargetsReady,
  allSelected,
  disabled,
  indeterminate,
  itemLabelPlural,
  labels,
  loadedCount,
  matchingLabels,
  onClearSelection,
  onToggleAll,
  pending,
  scope,
  selectedCount,
  unavailableReason,
}: {
  actions: readonly MessageListBulkAction[];
  areTargetsReady: boolean;
  allSelected: boolean;
  disabled: boolean;
  indeterminate: boolean;
  itemLabelPlural: string;
  labels: MessageListBulkLabels | null;
  loadedCount: number;
  matchingLabels: MessageListMatchingLabels | null;
  onClearSelection: () => void;
  onToggleAll: (selected: boolean) => void;
  pending: boolean;
  scope: MessageListSelectionScope | null;
  selectedCount: number;
  unavailableReason?: string;
}) => {
  const inlineActions = actions
    .filter(
      (action) =>
        action.promoted === true &&
        action.id !== "toggle-importance" &&
        action.id !== "mark-threads-unread"
    )
    .slice(0, INLINE_ACTION_LIMIT);
  const actionsDisabled = disabled || !areTargetsReady || selectedCount === 0;
  const hasEnabledActions = actions.some((action) => action.disabled !== true);
  const showScope =
    scope !== null && (allSelected || scope.allMatching || !hasEnabledActions);
  const detail =
    unavailableReason ??
    actions.find((action) => action.disabledReason !== undefined)
      ?.disabledReason;

  return (
    <section aria-label={`Selected ${itemLabelPlural}`} data-selection-tray="">
      <Surface variant="floating">
        <div className="flex min-w-0 items-center gap-2.5 ps-2 pe-1.5">
          <IconButtonTooltip
            label={
              allSelected
                ? "Clear selection"
                : `Select all ${loadedCount} loaded`
            }
            shortcut={
              !disabled && (
                <ShortcutHint
                  shortcutId={
                    allSelected ? "list-clear-selection" : "list-select-all"
                  }
                />
              )
            }
          >
            <Checkbox
              aria-label={
                allSelected
                  ? `Clear selected ${itemLabelPlural}`
                  : `Select all ${loadedCount} loaded ${itemLabelPlural}`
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
            {showScope ? (
              <MessageListSelectionScopeToggle
                disabled={disabled}
                itemLabelPlural={itemLabelPlural}
                scope={scope}
              />
            ) : (
              <div className="flex min-w-0 items-center gap-2.5">
                <p className="truncate text-caption font-medium text-fg tabular-nums">
                  {`${selectedCount} selected`}
                </p>
                {!allSelected && (
                  <div className="hidden @xl:block">
                    <Button
                      aria-label={`Select all ${loadedCount} loaded ${itemLabelPlural}`}
                      disabled={disabled}
                      onClick={() => {
                        onToggleAll(true);
                      }}
                      size="xs"
                      variant="secondary"
                    >
                      Select all {loadedCount}
                    </Button>
                  </div>
                )}
              </div>
            )}
            {detail !== undefined && (
              <output className="block truncate text-caption text-muted-fg">
                {detail}
              </output>
            )}
          </div>
        </div>

        <div
          aria-hidden
          className="mx-1 hidden h-4 w-px shrink-0 bg-fg/10 @md:block"
        />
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

        <div aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-fg/10" />
        {actions.length > 0 && (
          <MessageListBulkActionsMenu
            actions={actions}
            disabled={actionsDisabled || !hasEnabledActions}
            scope={showScope ? null : scope}
          />
        )}

        <IconButtonTooltip
          label="Clear selection"
          shortcut={
            !disabled && <ShortcutHint shortcutId="list-clear-selection" />
          }
        >
          <Button
            chrome="toolbar"
            aria-label="Clear selection"
            disabled={disabled}
            onClick={onClearSelection}
            size="icon-sm"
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
