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
import { isSortable } from "@dnd-kit/dom/sortable";
import { reorderAnimation } from "@quieter/ui/reorder-motion";

export const reorderPointerSensor = PointerSensor.configure({
  activationConstraints: (event) =>
    event.pointerType === "touch"
      ? [new PointerActivationConstraints.Delay({ tolerance: 8, value: 220 })]
      : [new PointerActivationConstraints.Distance({ value: 5 })],
});

export const reorderPlugins = [
  ...defaultPreset.plugins.filter(
    (plugin) => plugin !== Cursor && plugin !== Accessibility
  ),
  configure(Accessibility, {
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
  }),
];

export const sortableReorderPlugins = [
  ...reorderPlugins.filter((plugin) => plugin !== Feedback),
  Feedback.configure({ feedback: "clone" }),
];

export const verticalModifiers = [RestrictToVerticalAxis];

export const verticalSortOptions = {
  modifiers: verticalModifiers,
  sensors: [reorderPointerSensor, KeyboardSensor],
  transition: reorderAnimation,
};

export const moveItem = <T>(items: readonly T[], from: number, to: number) => {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) {
    next.splice(to, 0, item);
  }
  return next;
};
