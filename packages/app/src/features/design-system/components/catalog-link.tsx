"use client";

import { useRouter } from "@tanstack/react-router";
import type { ComponentPropsWithoutRef } from "react";

/**
 * Moves between the public UI site's own pages. The package's route contract
 * covers the mail apps, so a typed `Link` cannot name these paths.
 */
export const CatalogLink = ({
  children,
  href,
  onClick,
  ...props
}: ComponentPropsWithoutRef<"a"> & { href: string }) => {
  const { history } = useRouter();
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        ) {
          return;
        }
        event.preventDefault();
        history.push(href);
      }}
    >
      {children}
    </a>
  );
};
