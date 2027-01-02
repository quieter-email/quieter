"use client";

import { selfHosted, siteUrl } from "@quieter/app/env";
import { Brand } from "@quieter/ui/brand";
import { Text } from "@quieter/ui/text";
import type { ReactNode } from "react";

import { AtmosphericBackground } from "./atmospheric-background";
import { LoadingState } from "./loading-page";
import { PublicSiteLink } from "./public-site-link";

export const AuthLayout = ({
  children,
  pending = false,
  title,
}: {
  children?: ReactNode;
  /** Shows a neutral loader over the same background until the page is known. */
  pending?: boolean;
  /** Omit when the page renders its own heading. */
  title?: string;
}) => (
  <main className="dark relative isolate min-h-dvh w-full overflow-hidden bg-canvas">
    <AtmosphericBackground variant="closing" />
    <div
      aria-hidden
      className="auth-background-shade pointer-events-none absolute inset-0"
    />
    <div className="relative z-10 flex min-h-dvh flex-col items-center justify-center px-6 py-16">
      {pending ? (
        <LoadingState className="flex-none" label="Loading" />
      ) : (
        <div className="w-full max-w-[22rem]">
          {selfHosted ? null : (
            <Brand
              // oxlint-disable-next-line shadcn/no-restyle -- Auth keeps the shared brand size centered above the form.
              className="mx-auto mb-8 h-6 w-24 text-fg"
              variant="combination"
            />
          )}
          {title === undefined ? null : (
            <Text as="h1" className="text-center" size="title" weight="medium">
              {title}
            </Text>
          )}
          {children}
          <nav
            aria-label="Legal"
            className="mt-10 flex flex-wrap justify-center gap-x-5 gap-y-2 text-caption text-muted-fg"
          >
            <PublicSiteLink
              className="rounded-sm underline underline-offset-2 hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
              href="/terms"
            >
              Terms
            </PublicSiteLink>
            <PublicSiteLink
              className="rounded-sm underline underline-offset-2 hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
              href="/privacy"
            >
              Privacy
            </PublicSiteLink>
            {selfHosted && (
              <>
                <PublicSiteLink
                  className="rounded-sm underline underline-offset-2 hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
                  href="/contact"
                >
                  Support
                </PublicSiteLink>
                {siteUrl && (
                  <PublicSiteLink
                    className="rounded-sm underline underline-offset-2 hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
                    href="/home"
                  >
                    Website
                  </PublicSiteLink>
                )}
              </>
            )}
          </nav>
        </div>
      )}
    </div>
  </main>
);
