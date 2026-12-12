import { Providers } from "@quieter/app/components/providers";
import { getDocumentHead } from "@quieter/app/lib/document-head";
import { ColorModeScript } from "@quieter/ui/color-mode";
import { FocusIndicators } from "@quieter/ui/focus-indicators";
import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  useLocation,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import { SiteFooter } from "#/components/site-footer";

import styles from "../styles.css?url";

const SiteDocument = ({ children }: Readonly<{ children: ReactNode }>) => {
  const isHome = useLocation({
    select: ({ pathname }) => pathname === "/home",
  });
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ColorModeScript forcedTheme={isHome ? "dark" : undefined} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
};

export const Route = createRootRoute({
  component: () => (
    <Providers>
      <FocusIndicators />
      <Outlet />
      <SiteFooter />
    </Providers>
  ),
  head: () =>
    getDocumentHead(
      typeof styles === "string" ? styles : "",
      import.meta.env.DEV
    ),
  shellComponent: SiteDocument,
});
