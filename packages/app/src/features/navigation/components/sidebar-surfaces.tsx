"use client";

import { cn } from "@quieter/ui/cn";
import { cva } from "class-variance-authority";

const sidebarSurfaceVariants = cva("rounded-md", {
  variants: {
    surface: {
      active: "pointer-events-none absolute inset-0 z-0 bg-selection",
    },
  },
});

export const sidebarNavButtonVariants = cva(
  "relative z-10 w-full justify-start gap-3 bg-transparent px-3 text-left hover:bg-transparent active:scale-100 active:bg-transparent aria-[current=page]:bg-transparent aria-[current=page]:hover:bg-transparent aria-[current=page]:active:bg-transparent motion-reduce:active:scale-100"
);

type SidebarActiveSurfaceProps = {
  className?: string;
};

export const SidebarActiveSurface = ({
  className,
}: SidebarActiveSurfaceProps) => (
  <span
    aria-hidden
    className={cn(sidebarSurfaceVariants({ surface: "active" }), className)}
  />
);
