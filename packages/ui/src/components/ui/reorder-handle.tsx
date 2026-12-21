"use client";

import { GripVerticalIcon } from "@hugeicons/core-free-icons";
import type { Ref } from "react";

import { Button } from "./button";
import { Icon } from "./icon";
import { IconButtonTooltip } from "./icon-button-tooltip";

export const ReorderHandle = ({
  disabled,
  label,
  ref,
}: {
  disabled?: boolean;
  label: string;
  ref: Ref<HTMLButtonElement>;
}) => (
  <IconButtonTooltip label={label}>
    <Button
      aria-label={label}
      className="shrink-0 touch-none"
      disabled={disabled}
      focusableWhenDisabled
      focusRing="inset"
      ref={ref}
      size="icon-xs"
      type="button"
      variant="ghost"
    >
      <Icon aria-hidden icon={GripVerticalIcon} tone="muted" />
    </Button>
  </IconButtonTooltip>
);
