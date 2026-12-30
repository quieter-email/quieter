import {
  privacyUrl,
  selfHosted,
  siteUrl,
  supportEmail,
  termsUrl,
} from "@quieter/app/env";
import { appRuntime, openExternalUrl } from "@quieter/app/runtime";
import type { PUBLIC_SITE_PATHS } from "@quieter/env/public";
import type { ComponentProps } from "react";

type PublicSitePath = (typeof PUBLIC_SITE_PATHS)[number];

const selfHostedLinks: Record<PublicSitePath, string | undefined> = {
  "/about": siteUrl,
  "/contact": supportEmail ? `mailto:${supportEmail}` : undefined,
  "/cookies": undefined,
  "/home": siteUrl,
  "/imprint": undefined,
  "/privacy": privacyUrl,
  "/terms": termsUrl,
};

export const PublicSiteLink = ({
  children,
  href,
  onClick,
  rel,
  target,
  ...props
}: Omit<ComponentProps<"a">, "href"> & { href: PublicSitePath }) => {
  const destination = selfHosted ? selfHostedLinks[href] : href;
  if (!destination) {
    return null;
  }
  const desktop = appRuntime.platform === "desktop";
  return (
    <a
      {...props}
      href={destination}
      onClick={(event) => {
        onClick?.(event);
        if (desktop && !event.defaultPrevented) {
          event.preventDefault();
          void openExternalUrl(destination);
        }
      }}
      rel={target === "_blank" ? "noreferrer" : rel}
      target={target}
    >
      {children}
    </a>
  );
};
