"use client";

import { applyMailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import type { MailboxSearchPatch } from "@quieter/app/features/mailbox/components/mailbox-workspace/use-mailbox-route-search";
import { mailboxSearchSchema } from "@quieter/app/route-search";
import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";

import { SidebarNavItem } from "./sidebar-nav-item";

export const SidebarMailboxNavItem = ({
  mailboxSearch,
  replace = true,
  ...props
}: ComponentProps<typeof SidebarNavItem> & {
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
