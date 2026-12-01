import { cn } from "../../lib/cn";

export const Skeleton = ({ className }: { className?: string }) => (
  <div
    aria-hidden
    className={cn("rounded-md bg-muted motion-safe:animate-pulse", className)}
  />
);
