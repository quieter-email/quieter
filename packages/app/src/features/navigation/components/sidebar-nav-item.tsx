"use client";

import { applyMailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import type { MailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { SidebarActiveSurface } from "@quieter/app/features/navigation/components/sidebar-surfaces";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import type { ButtonProps } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import type { IconProps } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import type { DesktopSidebarMode } from "@quieter/ui/workspace-sidebar";
import {
  sidebarLabelMotionClassName,
  WorkspaceSidebarButton,
} from "@quieter/ui/workspace-sidebar";
import { Link } from "@tanstack/react-router";
import { createContext, use } from "react";
import type { MouseEventHandler, ReactNode } from "react";

export const SidebarMode = createContext<"standard" | DesktopSidebarMode>(
  "standard"
);

type SidebarNavItemProps = Omit<
  ButtonProps,
  "onMouseEnter" | "onMouseLeave"
> & {
  active?: boolean;
  activeSurfaceClassName?: string;
  children: ReactNode;
  entry?: { icon: IconProps["icon"]; label: string };
  onMouseEnter?: MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: MouseEventHandler<HTMLDivElement>;
  trailing?: ReactNode;
};

export const SidebarNavItem = ({
  active,
  activeSurfaceClassName,
  children,
  className,
  entry,
  onBlur,
  onFocus,
  onMouseEnter,
  onMouseLeave,
  trailing,
  variant = "ghost",
  ...buttonProps
}: SidebarNavItemProps) => {
  const mode = use(SidebarMode);
  if (mode === "rail" && entry) {
    return (
      <div
        className="flex justify-center py-0.5"
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
      >
        <IconButtonTooltip label={entry.label}>
          <WorkspaceSidebarButton
            mode="rail"
            treatment="navigation"
            aria-label={entry.label}
            className={className}
            onBlur={onBlur}
            onFocus={onFocus}
            variant={variant}
            {...buttonProps}
          >
            <Icon icon={entry.icon} />
          </WorkspaceSidebarButton>
        </IconButtonTooltip>
      </div>
    );
  }
  return (
    <div
      className={cn("group relative flex w-full items-center", {
        "hover:bg-control-hover [[data-popover-popup]_&]:hover:bg-popover-highlight":
          active !== true,
        "my-0.5 rounded-sm": mode === "preview",
        "my-px rounded-sm": mode === "expanded",
        "rounded-md py-px": mode === "standard",
      })}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {active === true ? (
        <SidebarActiveSurface
          className={cn(
            { "rounded-sm": mode !== "standard" },
            activeSurfaceClassName
          )}
        />
      ) : null}
      <WorkspaceSidebarButton
        mode={mode === "rail" ? "expanded" : mode}
        treatment="navigation"
        className={className}
        onBlur={onBlur}
        onFocus={onFocus}
        variant={variant}
        {...buttonProps}
      >
        {entry && (
          <Icon
            icon={entry.icon}
            tone={mode === "standard" ? "default" : "muted"}
          />
        )}
        {entry && mode !== "standard" ? (
          <span
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2.5",
              sidebarLabelMotionClassName
            )}
          >
            {children}
          </span>
        ) : (
          children
        )}
      </WorkspaceSidebarButton>
      {trailing}
    </div>
  );
};

export const SidebarMailboxNavItem = ({
  mailboxSearch,
  replace = true,
  ...props
}: SidebarNavItemProps & {
  mailboxSearch?: MailboxSearchPatch;
  replace?: boolean;
}) => (
  <SidebarNavItem
    {...props}
    {...(mailboxSearch === undefined
      ? {}
      : {
          nativeButton: false,
          render: (
            <Link
              replace={replace}
              resetScroll={false}
              search={(previous) =>
                applyMailboxSearchPatch(
                  mailboxSearchSchema.parse(previous),
                  mailboxSearch
                )
              }
              to="/"
            />
          ),
          role: "link",
        })}
  />
);
