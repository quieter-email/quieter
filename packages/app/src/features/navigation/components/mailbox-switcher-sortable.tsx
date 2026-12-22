"use client";

import { CollisionPriority, CollisionType } from "@dnd-kit/abstract";
import type { CollisionDetector } from "@dnd-kit/abstract";
import { useDragDropManager } from "@dnd-kit/react";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { appEaseOut } from "@quieter/app/features/motion/app-motion";
import { useReorderRow } from "@quieter/app/lib/reorder";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { sortableRowClassName } from "@quieter/ui/reorder-motion";
import { m, useReducedMotion } from "motion/react";
import type { ReactNode, Ref } from "react";

export type SwitcherDragData = {
  groupId: string;
  mailboxId?: string;
  name: string;
};

// Read live bounds because team headers move while their mailbox lists collapse.
// Clamp the pointer into the visible list so drags past an edge keep the nearest row.
const switcherCollision: CollisionDetector = ({ droppable, dragOperation }) => {
  const pointerY = dragOperation.position.current.y;
  const element = "element" in droppable ? droppable.element : null;
  const list =
    element instanceof HTMLElement
      ? element.closest("[data-mailbox-switcher-list]")
      : null;
  if (!(element instanceof HTMLElement) || !list) {
    return null;
  }
  const panel = list.getBoundingClientRect();
  // Measure the slot, not the translation of a row animating into it.
  const top = panel.top + element.offsetTop - list.scrollTop;
  const height =
    element.querySelector<HTMLElement>("[data-mailbox-switcher-navigation-row]")
      ?.offsetHeight ?? element.offsetHeight;
  if (top + height <= panel.top || top >= panel.bottom) {
    return null;
  }
  const y = Math.min(Math.max(pointerY, panel.top), panel.bottom);
  return {
    id: droppable.id,
    priority: CollisionPriority.Normal,
    type: CollisionType.Collision,
    value: -Math.abs(y - (top + height / 2)),
  };
};

export const SwitcherMailboxRow = ({
  children,
  disabled,
  groupId,
  index,
  mailboxId,
  name,
}: {
  children: (handleRef: Ref<HTMLButtonElement>) => ReactNode;
  disabled: boolean;
  groupId: string;
  index: number;
  mailboxId: string;
  name: string;
}) => {
  const { ref, handleRef } = useReorderRow<SwitcherDragData>({
    collisionDetector: switcherCollision,
    data: { groupId, mailboxId, name },
    disabled,
    group: `mailboxes:${groupId}`,
    id: JSON.stringify([groupId, mailboxId]),
    index,
  });
  return (
    <div
      className={sortableRowClassName}
      data-mailbox-switcher-group={groupId}
      data-mailbox-switcher-mailbox={mailboxId}
      data-mailbox-switcher-navigation-row
      ref={ref}
    >
      {children(handleRef)}
    </div>
  );
};

export const SwitcherTeamLabel = ({
  closed,
  name,
  unread,
}: {
  closed: boolean;
  name: string;
  unread: boolean;
}) => {
  const reducedMotion = useReducedMotion();
  return (
    <>
      <m.span
        animate={{ rotate: closed ? 0 : 90 }}
        className="flex size-4 shrink-0 items-center justify-center text-muted-fg"
        initial={false}
        transition={{
          duration: reducedMotion === true ? 0 : 0.2,
          ease: appEaseOut,
        }}
      >
        <Icon aria-hidden size={12} icon={ArrowRight01Icon} />
      </m.span>
      <span className="min-w-0 truncate text-caption text-muted-fg">
        {name}
      </span>
      {unread && (
        <>
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-primary"
          />
          <span className="sr-only">Unread mail</span>
        </>
      )}
    </>
  );
};

export const SwitcherTeamSection = ({
  children,
  collapsed,
  disabled,
  groupId,
  index,
  name,
  onRestored,
  renderHeader,
  sortingTeams,
}: {
  children: ReactNode;
  collapsed: boolean;
  disabled: boolean;
  groupId: string;
  index: number;
  name: string;
  onRestored?: () => void;
  renderHeader: (handleRef: Ref<HTMLButtonElement>) => ReactNode;
  sortingTeams: boolean;
}) => {
  const reducedMotion = useReducedMotion();
  const closed = collapsed || sortingTeams;
  const dragManager = useDragDropManager<SwitcherDragData>();
  const { ref, handleRef } = useReorderRow<SwitcherDragData>({
    collisionDetector: switcherCollision,
    data: { groupId, name },
    disabled,
    group: "teams",
    id: JSON.stringify([groupId, null]),
    index,
  });
  return (
    // The sensor measures the expanded section before the mailbox rows collapse.
    <section
      data-mailbox-switcher-team={groupId}
      ref={ref}
      className={cn(sortableRowClassName, "data-dnd-dragging:h-auto!")}
    >
      <div
        data-mailbox-switcher-group={groupId}
        data-mailbox-switcher-navigation-row
      >
        <div className="flex items-center gap-1">{renderHeader(handleRef)}</div>
      </div>
      <m.div
        animate={{ height: closed ? 0 : "auto", opacity: closed ? 0 : 1 }}
        className="overflow-hidden"
        inert={closed}
        onUpdate={() => {
          if (sortingTeams) {
            dragManager?.collisionObserver.forceUpdate(true);
          }
        }}
        onAnimationComplete={() => {
          if (!closed) {
            onRestored?.();
          }
        }}
        initial={false}
        transition={{
          height: {
            duration: reducedMotion === true ? 0 : 0.24,
            ease: appEaseOut,
          },
          opacity: { duration: reducedMotion === true ? 0 : 0.16 },
        }}
      >
        <div className="space-y-0.5">{children}</div>
      </m.div>
    </section>
  );
};
