"use client";

import { MoreVerticalIcon } from "@hugeicons/core-free-icons";
import { applyMailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import type { MailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { loadLabelsWorkspacePanel } from "@quieter/app/features/mailbox/components/mailbox-workspace/workspace-component-loaders";
import { MailboxLabelSwatch } from "@quieter/app/features/message-labels/components/mailbox-label-swatch";
import {
  computeEffectiveHiddenLabelIds,
  useSidebarLabelVisibility,
} from "@quieter/app/features/message-labels/domain/sidebar-label-visibility";
import { getUserLabels } from "@quieter/app/features/message-search/state/message-list-search-state";
import { SidebarMailboxNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import type { MailboxCategory } from "@quieter/app/lib/mail";
import { labelsQueryOptions } from "@quieter/app/lib/mail/labels-query";
import { managedLabelCountsQueryOptions } from "@quieter/app/lib/managed-mailbox-organization-query";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import { Button } from "@quieter/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Skeleton } from "@quieter/ui/skeleton";
import { Text } from "@quieter/ui/text";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { getLabelUpdates } from "../../message-labels/components/label-update-mutation";
import { createSidebarLabelSearch } from "../domain/sidebar-label-search";
import type {
  SidebarEntry,
  SidebarItemLayout,
} from "../domain/sidebar-preferences";
import { SidebarContextMenu } from "./sidebar-context-menu";
import {
  SidebarLabelDialogs,
  useSidebarLabelFilterReplacement,
  useSidebarSearchNavigation,
} from "./sidebar-label-actions";
import type { SidebarLabelDialogState } from "./sidebar-label-actions";
import { SidebarSectionItems } from "./sidebar-section-items";

type SidebarLabelNavProps = {
  canManage: boolean;
  embedded: boolean;
  mailboxId: string | null;
  mailboxProvider: "gmail" | "managed";
  onItemsChange?: (items: readonly SidebarEntry[]) => void;
  onManageLabels: () => void;
  onRequestClose?: () => void;
  onSearch: (query: string) => void;
  layout: SidebarItemLayout;
  searchQuery: string;
  selectedMailbox: MailboxCategory | null;
};

const isNonemptyMailboxId = (
  mailboxId: string | null | undefined
): mailboxId is string => (mailboxId?.trim() ?? "") !== "";

export const SidebarLabelLoading = () => (
  <div className="flex h-7.5 items-center gap-3 px-3">
    <output className="sr-only">Loading labels</output>
    <Skeleton className="size-3.5" />
    <Skeleton className="h-2.5 w-16" />
  </div>
);

export const SidebarLabelNav = ({
  canManage,
  embedded,
  mailboxId,
  mailboxProvider,
  onItemsChange,
  onManageLabels,
  onRequestClose,
  onSearch,
  layout,
  searchQuery,
  selectedMailbox,
}: SidebarLabelNavProps) => {
  const queryClient = useQueryClient();
  const navigateSearch = useSidebarSearchNavigation();
  const replaceLabelFilters = useSidebarLabelFilterReplacement();
  const [labelDialog, setLabelDialog] =
    useState<SidebarLabelDialogState | null>(null);
  const labelNavRef = useRef<HTMLElement>(null);
  // Rows in the portalled More list anchor to its trigger, which stays put.
  const findLabelRow = (key: string) =>
    labelNavRef.current?.querySelector<HTMLElement>(
      `[data-sidebar-label-key="${CSS.escape(key)}"]`
    ) ??
    labelNavRef.current?.querySelector<HTMLElement>("[data-sidebar-more]") ??
    null;
  if (
    labelDialog !== null &&
    (!canManage || labelDialog.request.mailboxId !== mailboxId)
  ) {
    setLabelDialog(null);
  }
  const sidebarLabelVisibility = useSidebarLabelVisibility();
  const {
    data: labels,
    isError: areLabelsError,
    isPending: areLabelsPending,
  } = useQuery(
    labelsQueryOptions(mailboxId ?? "", isNonemptyMailboxId(mailboxId))
  );
  const labelsUnavailable = areLabelsError && labels === undefined;

  const { data: managedLabelCounts = [] } = useQuery(
    managedLabelCountsQueryOptions(
      mailboxId ?? "",
      mailboxProvider === "managed" && isNonemptyMailboxId(mailboxId)
    )
  );
  const managedLabelCountById = new Map(
    managedLabelCounts.map((record) => [record.labelId, record.count])
  );
  const labelUpdates = getLabelUpdates({
    mailboxId: mailboxId ?? "",
    mailboxProvider,
    queryClient,
  });
  const labelUpdateState = useSelector(labelUpdates.state);
  const userLabels = getUserLabels(
    labelUpdates.project(labels ?? [], labelUpdateState)
  );
  const effectiveHiddenLabelIds = computeEffectiveHiddenLabelIds(
    mailboxProvider,
    userLabels,
    sidebarLabelVisibility.get(mailboxId ?? "")
  );
  const visibleUserLabels = userLabels.filter(
    (label) => !effectiveHiddenLabelIds.has(label.id)
  );
  const labelSearch = createSidebarLabelSearch(searchQuery);
  const labelTitle = "Labels";
  const labelNounPlural = "labels";
  const showsLabelRows =
    !areLabelsPending && !labelsUnavailable && visibleUserLabels.length > 0;
  const navItems = showsLabelRows
    ? visibleUserLabels.map((label) => ({
        color: label.color,
        id: label.id,
        label: label.name,
      }))
    : [];
  const manageLabelsPatch: MailboxSearchPatch = {
    mailbox: "inbox",
    mailboxId,
    messageId: null,
    query: null,
    view: "labels",
    workspace: null,
  };
  const openManageLabels = () => {
    if (embedded) {
      onManageLabels();
    }
    onRequestClose?.();
  };

  const navItemsKey = JSON.stringify(navItems);
  const reportNavItems = useEffectEvent(() => {
    onItemsChange?.(navItems);
  });
  useEffect(() => {
    reportNavItems();
  }, [navItemsKey, onItemsChange]);

  const renderLabelNavContent = (): ReactNode => {
    if (areLabelsPending) {
      return <SidebarLabelLoading />;
    }
    if (labelsUnavailable) {
      return (
        <div className="px-2 py-1 text-caption text-destructive">
          Could not load {labelNounPlural}.
        </div>
      );
    }
    if (visibleUserLabels.length === 0) {
      return (
        <div className="flex min-h-7.5 items-center px-2 text-caption text-muted-fg">
          No {labelNounPlural} shown.
        </div>
      );
    }
    const renderLabel = (label: (typeof visibleUserLabels)[number]) => {
      const filter = labelSearch(label.name, [label.id]);
      const isActive = selectedMailbox !== null && filter.state === "included";
      const labelSearchPatch: MailboxSearchPatch = {
        mailbox: selectedMailbox ?? "inbox",
        mailboxId,
        messageId: null,
        searchFolder: null,
        view: "inbox",
        workspace: null,
      };
      const runLabelSearch = (query: string) => {
        if (embedded) {
          onSearch(query);
        } else {
          navigateSearch({ ...labelSearchPatch, query });
        }
        onRequestClose?.();
      };
      return (
        <div className="w-full" key={label.id}>
          <SidebarContextMenu
            actions={[
              ...filter.actions(runLabelSearch),
              ...(canManage && isNonemptyMailboxId(mailboxId)
                ? [
                    {
                      label: "Edit label",
                      onSelect: () => {
                        setLabelDialog({
                          open: true,
                          request: {
                            anchor: () => findLabelRow(label.id),
                            kind: "edit",
                            label,
                            mailboxId,
                            mailboxProvider,
                          },
                        });
                      },
                    },
                    {
                      label: "Delete label",
                      onSelect: () => {
                        setLabelDialog({
                          open: true,
                          request: {
                            anchor: () => findLabelRow(label.id),
                            kind: "delete",
                            label,
                            mailboxId,
                            mailboxProvider,
                          },
                        });
                      },
                      tone: "destructive" as const,
                    },
                  ]
                : []),
            ]}
          >
            <SidebarMailboxNavItem
              active={isActive}
              aria-current={isActive ? "page" : undefined}
              className="min-w-0"
              data-sidebar-label-key={label.id}
              mailboxSearch={
                embedded
                  ? undefined
                  : { ...labelSearchPatch, query: filter.includeQuery }
              }
              onClick={() => {
                if (embedded) {
                  onSearch(filter.includeQuery);
                }
                onRequestClose?.();
              }}
              type="button"
              variant="ghost"
            >
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                <MailboxLabelSwatch color={label.color} kind="dot" />
              </span>
              <span className="min-w-0 truncate">{label.name}</span>
              {filter.state === "excluded" && selectedMailbox !== null && (
                <Text as="span" size="micro" tone="muted">
                  Excluded
                </Text>
              )}
              {mailboxProvider === "managed" ? (
                <span className="ml-auto text-micro text-muted-fg tabular-nums">
                  {managedLabelCountById.get(label.id) ?? 0}
                </span>
              ) : null}
            </SidebarMailboxNavItem>
          </SidebarContextMenu>
        </div>
      );
    };
    return (
      <SidebarSectionItems
        items={visibleUserLabels}
        layout={layout}
        renderItem={renderLabel}
        sectionLabel={labelTitle}
      />
    );
  };

  return (
    <Collapsible className="mt-5" defaultOpen>
      <div>
        <SidebarContextMenu
          actions={
            canManage
              ? [
                  {
                    label: `Manage ${labelNounPlural}`,
                    onSelect: () => {
                      if (!embedded) {
                        navigateSearch(manageLabelsPatch);
                      }
                      openManageLabels();
                    },
                  },
                ]
              : []
          }
        >
          <div className="flex h-6 items-center justify-between px-2.5">
            <CollapsibleTrigger variant="navigation">
              {labelTitle}
            </CollapsibleTrigger>
            {canManage && (
              <IconButtonTooltip label={`Manage ${labelNounPlural}`}>
                <Button
                  aria-label={`Manage ${labelNounPlural}`}
                  nativeButton={embedded}
                  onClick={openManageLabels}
                  onFocus={() => void loadLabelsWorkspacePanel()}
                  onMouseEnter={() => void loadLabelsWorkspacePanel()}
                  onPointerDown={() => void loadLabelsWorkspacePanel()}
                  render={
                    embedded ? undefined : (
                      <Link
                        replace
                        resetScroll={false}
                        search={(previous) =>
                          applyMailboxSearchPatch(
                            mailboxSearchSchema.parse(previous),
                            manageLabelsPatch
                          )
                        }
                        to="/"
                      />
                    )
                  }
                  className="-me-1.25"
                  role={embedded ? "button" : "link"}
                  size="icon-xs"
                  type="button"
                  variant="ghost"
                >
                  <Icon aria-hidden size={14} icon={MoreVerticalIcon} />
                </Button>
              </IconButtonTooltip>
            )}
          </div>
        </SidebarContextMenu>
      </div>

      <CollapsiblePanel>
        <nav
          aria-label={labelTitle}
          className="flex flex-col"
          ref={labelNavRef}
        >
          {renderLabelNavContent()}
        </nav>
      </CollapsiblePanel>
      <SidebarLabelDialogs
        onDeleted={(request) => {
          if (selectedMailbox === null) {
            return;
          }
          replaceLabelFilters({
            inScope: (route) =>
              route.view !== "all-inboxes" &&
              (route.mailboxId ?? mailboxId) === request.mailboxId,
            nextName: null,
            previousNames: [request.label.id, request.label.name],
          });
        }}
        onOpenChange={(open) => {
          setLabelDialog((current) => current && { ...current, open });
        }}
        onRenamed={(request, label) => {
          replaceLabelFilters({
            inScope: (route) =>
              route.view !== "all-inboxes" &&
              (route.mailboxId ?? mailboxId) === request.mailboxId,
            nextName: label.name,
            previousNames: [request.label.name],
          });
        }}
        state={labelDialog}
      />
    </Collapsible>
  );
};
