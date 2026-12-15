import { cn } from "@quieter/ui/cn";
import type { ReactNode } from "react";

// One example per row: a label column aligned with the first 32px control and
// a demo column that takes the remaining width.
export const ShowcaseRow = ({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) => (
  <div className="flex flex-col gap-2 py-3 @2xl:flex-row @2xl:gap-6">
    <p className="flex shrink-0 items-center self-start text-body-sm text-muted-fg @2xl:min-h-8 @2xl:w-44">
      {label}
    </p>
    <div className="@container flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-3">
      {children}
    </div>
  </div>
);

// A labeled example on the app canvas, so Panel and Section layers read the
// way they do in the product in every theme.
export const ShowcaseExample = ({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label: string;
}) => (
  <figure className="flex min-w-0 flex-col gap-2">
    <figcaption className="text-caption text-muted-fg">{label}</figcaption>
    <div
      className={cn(
        "flex min-w-0 flex-1 flex-col rounded-panel bg-canvas p-2",
        className
      )}
    >
      {children}
    </div>
  </figure>
);

export const ShowcaseExampleGrid = ({ children }: { children: ReactNode }) => (
  <div className="grid gap-x-4 gap-y-6 @2xl:grid-cols-2">{children}</div>
);
