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
