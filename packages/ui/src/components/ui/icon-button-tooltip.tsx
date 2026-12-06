"use client";

import type { ReactNode } from "react";

import { popupSideOffset } from "./popup-surface";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

type IconButtonTooltipProps = {
  children: ReactNode;
  label: string;
  shortcut?: ReactNode;
  sideOffset?: number;
};

export const IconButtonTooltip = ({
  children,
  label,
  shortcut,
  sideOffset = popupSideOffset,
}: IconButtonTooltipProps) => (
  <Tooltip>
    <TooltipTrigger className="inline-flex" render={<span />}>
      {children}
    </TooltipTrigger>
    <TooltipContent
      className="min-w-0 px-2 py-1 text-center"
      sideOffset={sideOffset}
    >
      {shortcut === undefined ? (
        label
      ) : (
        <span className="inline-flex items-center gap-2">
          {label}
          {shortcut}
        </span>
      )}
    </TooltipContent>
  </Tooltip>
);
