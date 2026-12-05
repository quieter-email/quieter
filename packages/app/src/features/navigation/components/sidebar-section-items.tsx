"use client";

import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@quieter/ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@quieter/ui/popover";
import { Fragment, useState } from "react";
import type { ReactNode } from "react";

import { groupSidebarEntries } from "../domain/sidebar-preferences";
import type { SidebarItemLayout } from "../domain/sidebar-preferences";
import { SidebarNavItem } from "./sidebar-nav-item";

export const SidebarSectionItems = <T extends { id: string }>({
  items,
  layout,
  renderItem,
  sectionLabel,
}: {
  items: readonly T[];
  layout: SidebarItemLayout;
  renderItem: (item: T) => ReactNode;
  sectionLabel: string;
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const { primary, secondary } = groupSidebarEntries(items, layout);
  const renderRow = (item: T) => (
    <Fragment key={item.id}>{renderItem(item)}</Fragment>
  );

  return (
    <>
      {primary.map(renderRow)}
      {secondary.length > 0 && (
        <Popover onOpenChange={setMoreOpen} open={moreOpen}>
          <SidebarNavItem
            aria-label={`More in ${sectionLabel}`}
            className="group/sidebar-more"
            data-sidebar-more=""
            render={<PopoverTrigger />}
          >
            <Icon
              aria-hidden
              className="group-data-popup-open/sidebar-more:rotate-90"
              icon={ArrowRight01Icon}
              tone="default"
            />
            More
          </SidebarNavItem>
          <PopoverContent
            align="start"
            aria-label={`More in ${sectionLabel}`}
            className="w-(--anchor-width) min-w-52"
            onClick={(event) => {
              // Plain activation of a row closes the list; modified clicks keep
              // their new-tab affordance, and portalled context menus bubble
              // through React without being inside this popup's DOM.
              if (
                event.button !== 0 ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                !(event.target instanceof Element)
              ) {
                return;
              }
              const entry = event.target.closest("a, button");
              if (entry !== null && event.currentTarget.contains(entry)) {
                setMoreOpen(false);
              }
            }}
            scrollable
            size="compact"
          >
            {secondary.map(renderRow)}
          </PopoverContent>
        </Popover>
      )}
    </>
  );
};
