"use client";

import {
  ArrowDown01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { Icon } from "@quieter/ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@quieter/ui/popover";
import {
  reorderLayoutTransition,
  reorderTransition,
} from "@quieter/ui/reorder-motion";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Fragment, createContext, use, useState } from "react";
import type { ReactNode } from "react";

import { groupSidebarEntries } from "../domain/sidebar-preferences";
import type { SidebarItemLayout } from "../domain/sidebar-preferences";
import { SidebarMode, SidebarNavItem } from "./sidebar-nav-item";

export const SidebarCustomizeMotionContext = createContext(false);

const hiddenRow = { opacity: 0, y: 8 };
const visibleRow = { opacity: 1, y: 0 };
const rowTransition = { ...reorderTransition, ...reorderLayoutTransition };

export const SidebarSectionItems = <T extends { id: string }>({
  items,
  layout,
  renderItem,
  sectionLabel,
  separateAfter,
}: {
  items: readonly T[];
  layout: SidebarItemLayout;
  renderItem: (item: T) => ReactNode;
  sectionLabel: string;
  separateAfter?: string;
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const customizing = use(SidebarCustomizeMotionContext);
  const reducedMotion = useReducedMotion() === true;
  const animateVisibility = customizing && !reducedMotion;
  const { primary, secondary } = groupSidebarEntries(items, layout);
  const mode = use(SidebarMode);

  return (
    <AnimatePresence initial={false} mode="popLayout">
      {primary.map((item) => (
        <m.div
          className="flow-root"
          animate={visibleRow}
          exit={animateVisibility ? hiddenRow : undefined}
          initial={animateVisibility ? hiddenRow : false}
          key={`entry:${item.id}`}
          layout="position"
          transition={rowTransition}
        >
          {renderItem(item)}
          {item.id === separateAfter &&
            (mode === "rail" || mode === "preview" ? (
              <div className="mx-auto my-3 h-px w-5 bg-fg/10" />
            ) : (
              <div className="h-3.5" />
            ))}
        </m.div>
      ))}
      {secondary.length > 0 && (
        <m.div
          className="flow-root"
          animate={visibleRow}
          exit={animateVisibility ? hiddenRow : undefined}
          initial={animateVisibility ? hiddenRow : false}
          key="more"
          layout="position"
          transition={rowTransition}
        >
          <Popover onOpenChange={setMoreOpen} open={moreOpen}>
            <SidebarNavItem
              aria-label={`More in ${sectionLabel}`}
              className="group/sidebar-more"
              data-sidebar-more=""
              entry={{
                icon: MoreHorizontalIcon,
                label: `More in ${sectionLabel}`,
              }}
              render={<PopoverTrigger />}
            >
              More
              <Icon
                aria-hidden
                className="group-data-popup-open/sidebar-more:rotate-180"
                icon={ArrowDown01Icon}
                tone="muted"
              />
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
              <SidebarMode value="standard">
                {secondary.map((item) => (
                  <Fragment key={item.id}>{renderItem(item)}</Fragment>
                ))}
              </SidebarMode>
            </PopoverContent>
          </Popover>
        </m.div>
      )}
    </AnimatePresence>
  );
};
