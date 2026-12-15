import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "../../lib/cn";

export const workspaceGutterClassName =
  "[--workspace-gutter:0px] lg:[--workspace-gutter:var(--workspace-gap-wide)]";

export const workspaceSectionVariants = cva(
  `${workspaceGutterClassName} overflow-hidden rounded-none border-0 bg-panel shadow-none [background-image:var(--panel-gradient)] lg:rounded-panel lg:border lg:border-fg/5 lg:shadow-workspace`,
  {
    defaultVariants: {
      centered: false,
      layout: "fill",
    },
    variants: {
      centered: {
        false: null,
        true: "items-center justify-center",
      },
      layout: {
        cell: "m-(--workspace-gutter) min-h-0 min-w-0 flex-1 flex-col lg:ml-0 lg:flex",
        fill: "absolute inset-(--workspace-gutter) flex min-h-0 min-w-0 flex-col",
        inset: "flex min-h-0 min-w-0 flex-col rounded-lg border border-fg/5",
        surface: "flex min-h-0 min-w-0 flex-col",
      },
    },
  }
);

export type WorkspaceSectionProps = ComponentPropsWithoutRef<"section"> &
  VariantProps<typeof workspaceSectionVariants>;

export const WorkspaceSection = ({
  centered = false,
  className,
  layout = "fill",
  ...props
}: WorkspaceSectionProps) => (
  <section
    {...props}
    className={cn(workspaceSectionVariants({ centered, layout }), className)}
  />
);

export const workspaceHeaderVariants = cva(
  "relative m-2 flex min-h-15 shrink-0 flex-col justify-center rounded-section bg-section tray-controls p-3.5 max-lg:surface-edge lg:m-0 lg:min-h-14 lg:rounded-none lg:bg-transparent lg:px-4 lg:py-2"
);

export type WorkspaceHeaderProps = ComponentPropsWithoutRef<"header">;

export const WorkspaceHeader = ({
  className,
  ...props
}: WorkspaceHeaderProps) => (
  <header {...props} className={cn(workspaceHeaderVariants(), className)} />
);

export const WorkspaceHeaderActionSlot = ({
  className,
  size = "icon",
  visible,
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  size?: "icon" | "icon-sm";
  visible: boolean;
}) => (
  <div
    {...props}
    aria-hidden={!visible}
    className={cn(
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- The slot animates its layout width, surrounding gap offset, and visibility together.
      "flex shrink-0 items-center self-stretch overflow-hidden transition-[width,margin-inline-start,opacity] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none",
      {
        "pointer-events-none w-0 opacity-0": !visible,
        "w-7 opacity-100": visible && size === "icon-sm",
        "w-8 opacity-100": visible && size === "icon",
      },
      className
    )}
    data-visible={visible}
    inert={!visible}
  />
);
