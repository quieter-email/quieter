"use client";

import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Icon } from "@quieter/ui/icon";
import { Fragment } from "react";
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
  const { primary, secondary } = groupSidebarEntries(items, layout);
  const renderRow = (item: T) => (
    <Fragment key={item.id}>{renderItem(item)}</Fragment>
  );

  return (
    <>
      {primary.map(renderRow)}
      {secondary.length > 0 && (
        <Collapsible>
          <SidebarNavItem
            aria-label={`More in ${sectionLabel}`}
            className="group/sidebar-more"
            render={<CollapsibleTrigger />}
          >
            <Icon
              aria-hidden
              className="group-data-panel-open/sidebar-more:rotate-90"
              icon={ArrowRight01Icon}
              tone="default"
            />
            More
          </SidebarNavItem>
          <CollapsiblePanel>
            <div className="ps-3">{secondary.map(renderRow)}</div>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </>
  );
};
