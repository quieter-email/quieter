"use client";

import type { Data } from "@dnd-kit/abstract";
import { configure } from "@dnd-kit/abstract";
import { RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers";
import {
  Accessibility,
  Cursor,
  defaultPreset,
  Feedback,
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
} from "@dnd-kit/dom";
import type { DragDropManager } from "@dnd-kit/dom";
import type { SortableDraggable } from "@dnd-kit/dom/sortable";
import { isSortable } from "@dnd-kit/dom/sortable";
import { cloneElement } from "@dnd-kit/dom/utilities";
import { DragDropProvider, useDragOperation } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import {
  reorderAnimation,
  sortableRowClassName,
} from "@quieter/ui/reorder-motion";
import { useLayoutEffect, useRef } from "react";
import type {
  ComponentProps,
  RefObject,
  KeyboardEvent as ReactKeyboardEvent,
} from "react";

const reorderPointerSensor = PointerSensor.configure({
  activationConstraints: (event) =>
    event.pointerType === "touch"
      ? [new PointerActivationConstraints.Delay({ tolerance: 8, value: 220 })]
      : [new PointerActivationConstraints.Distance({ value: 5 })],
});

const basePlugins = defaultPreset.plugins.filter(
  (plugin) =>
    plugin !== Cursor && plugin !== Accessibility && plugin !== Feedback
);
const announcements = configure(Accessibility, {
  announcements: {
    dragend: ({ canceled, operation: { source } }) => {
      const value: unknown = source?.data.name;
      const name = typeof value === "string" ? value : "item";
      if (canceled) {
        return `Canceled move for ${name}.`;
      }
      return isSortable(source)
        ? `Dropped ${name} at position ${source.index + 1}.`
        : `Dropped ${name}.`;
    },
    dragover: ({ operation: { source, target } }) =>
      isSortable(target) && source?.id !== target.id
        ? `Position ${target.index + 1}.`
        : undefined,
    dragstart: ({ operation: { source } }) => {
      const name: unknown = source?.data.name;
      return typeof name === "string" ? `Picked up ${name}.` : undefined;
    },
  },
});

const cloneFeedback = Feedback.configure({
  dropAnimation: reorderAnimation,
  feedback: "clone",
});
const sensors = [reorderPointerSensor, KeyboardSensor];
const plugins = [...basePlugins, announcements, cloneFeedback];
const verticalModifiers = [RestrictToVerticalAxis];

const presets = {
  // A destination can be an empty group. Its drop zone renders the preview.
  destinations: {
    plugins: [
      ...basePlugins,
      announcements,
      Feedback.configure({ dropAnimation: { duration: 0 }, feedback: "move" }),
    ],
    sensors: [
      reorderPointerSensor,
      KeyboardSensor.configure({ offset: { x: 0, y: 18 } }),
    ],
  },
  list: { plugins, sensors },
  // Menu items already own keyboard navigation and live announcements.
  menu: {
    plugins: [...basePlugins, cloneFeedback],
    sensors: [reorderPointerSensor],
  },
};

type ReorderProps<T extends Data> = Pick<
  ComponentProps<typeof DragDropProvider<T>>,
  "children" | "onDragStart" | "onDragEnd"
> & {
  mode?: keyof typeof presets;
  onReorder?: (
    move: Pick<SortableDraggable<T>, "id" | "data" | "initialIndex" | "index">
  ) => void;
};

export const ReorderProvider = <T extends Data = Data>({
  mode = "list",
  onReorder,
  onDragEnd,
  ...props
}: ReorderProps<T>) => (
  <DragDropProvider<T>
    {...presets[mode]}
    modifiers={verticalModifiers}
    onDragEnd={(event, manager) => {
      onDragEnd?.(event, manager);
      const { source } = event.operation;
      if (
        !event.canceled &&
        isSortable(source) &&
        source.index >= 0 &&
        source.initialIndex !== source.index
      ) {
        onReorder?.(source);
      }
    }}
    {...props}
  />
);

type ReorderRowOptions<T extends Data> = Pick<
  Parameters<typeof useSortable<T>>[0],
  "data" | "disabled" | "group" | "id" | "index" | "collisionDetector"
>;

const transition = { ...reorderAnimation, idle: true };

export const useReorderRow = <T extends Data>(
  options: ReorderRowOptions<T>
) => {
  const { group } = options;
  return useSortable<T>({
    ...options,
    accept: group,
    transition,
    type: group,
  });
};

// Explicit drop zones need the same inert copy as the sortable feedback plugin.
// Only copy the contents, as the source wrapper is positioned under the pointer.
export const ReorderPreview = ({
  previewRef,
  grouped,
}: {
  previewRef: RefObject<HTMLLIElement | null>;
  grouped: boolean;
}) => {
  const { source } = useDragOperation();
  useLayoutEffect(() => {
    const contents = source?.element?.firstElementChild;
    const slot = previewRef.current;
    if (!contents || !slot) {
      return;
    }
    const copy = cloneElement(contents);
    copy.removeAttribute("id");
    for (const node of copy.querySelectorAll("[id]")) {
      node.removeAttribute("id");
    }
    slot.replaceChildren(copy);
  }, [source, previewRef]);
  return (
    <li
      inert
      aria-hidden
      ref={previewRef}
      className={sortableRowClassName}
      data-grouped={grouped || undefined}
      data-reorder-preview=""
    />
  );
};

// A dialog or menu can consume Escape before it reaches the pointer sensor.
export const useReorderEscape = <T extends Data>() => {
  const dragManagerRef = useRef<DragDropManager<T> | null>(null);
  const handleEscapeCapture = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || !dragManagerRef.current) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    dragManagerRef.current.actions.stop({
      canceled: true,
      event: event.nativeEvent,
    });
  };
  return { dragManagerRef, handleEscapeCapture };
};

export const moveItem = <T,>(items: readonly T[], from: number, to: number) => {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) {
    next.splice(to, 0, item);
  }
  return next;
};
