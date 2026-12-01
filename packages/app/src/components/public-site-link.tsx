import { appRuntime, openExternalUrl } from "@quieter/app/runtime";
import type { PUBLIC_SITE_PATHS } from "@quieter/env/public";
import type { ComponentProps } from "react";

type PublicSitePath = (typeof PUBLIC_SITE_PATHS)[number];

export const PublicSiteLink = ({
  children,
  href,
  onClick,
  rel,
  target,
  ...props
}: Omit<ComponentProps<"a">, "href"> & { href: PublicSitePath }) => {
  const desktop = appRuntime.platform === "desktop";
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (desktop && !event.defaultPrevented) {
          event.preventDefault();
          void openExternalUrl(href);
        }
      }}
      rel={target === "_blank" ? "noreferrer" : rel}
      target={target}
    >
      {children}
    </a>
  );
};
