"use client";

import { Cancel01Icon, SidebarLeftIcon } from "@hugeicons/core-free-icons";
import { AssistantSidebarTrigger } from "@quieter/app/features/chat/components/assistant-sidebar-context";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import type { ComponentProps, ReactNode } from "react";

export const MailSubviewHeader = ({
  children,
  compactActions = false,
  className,
  closeAction,
  onOpenSidebar,
  title,
  titleAccessory,
  titleAs = "h1",
  titleClassName,
  titleSize = "lg",
}: {
  children?: ReactNode;
  compactActions?: boolean;
  className?: string;
  closeAction?: {
    disabled?: boolean;
    label: string;
    onClick: () => void;
  };
  onOpenSidebar?: () => void;
  title: string;
  titleAccessory?: ReactNode;
  titleAs?: "span" | "h1";
  titleClassName?: string;
  titleSize?: ComponentProps<typeof Text>["size"];
}) => {
  const handleClose = closeAction?.onClick;
  return (
    <div className={cn("flex shrink-0 items-center gap-2", className)}>
      {closeAction ? (
        <IconButtonTooltip label={closeAction.label}>
          <Button
            aria-label={closeAction.label}
            disabled={closeAction.disabled}
            chrome="toolbar"
            onClick={handleClose}
            size="icon"
            type="button"
            variant="secondary"
          >
            <Icon aria-hidden icon={Cancel01Icon} />
          </Button>
        </IconButtonTooltip>
      ) : null}
      {onOpenSidebar ? (
        <div className="shrink-0 lg:hidden">
          <IconButtonTooltip label="Open sidebar">
            <Button
              aria-label="Open sidebar"
              chrome="toolbar"
              onClick={onOpenSidebar}
              size="icon"
              type="button"
              variant="secondary"
            >
              <Icon aria-hidden icon={SidebarLeftIcon} />
            </Button>
          </IconButtonTooltip>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <Text
          as={titleAs}
          className={titleClassName}
          size={titleSize}
          truncate
          weight="medium"
        >
          {title}
        </Text>
        {titleAccessory}
      </div>
      {children}
      <AssistantSidebarTrigger
        size={compactActions ? "icon-sm" : "icon"}
        variant={compactActions ? "ghost" : "secondary"}
        className="data-[sidebar-open=true]:-ms-2"
      />
    </div>
  );
};
