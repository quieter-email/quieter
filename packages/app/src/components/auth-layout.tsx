"use client";

import { Brand } from "@quieter/ui/brand";
import { cn } from "@quieter/ui/cn";
import { Text } from "@quieter/ui/text";
import type { ReactNode } from "react";

import { AtmosphericBackground } from "./atmospheric-background";
import { PublicSiteLink } from "./public-site-link";

export const AuthLayout = ({
  align = "center",
  children,
  title,
}: {
  align?: "center" | "start";
  children: ReactNode;
  title: string;
}) => (
  <main className="dark relative isolate min-h-dvh w-full overflow-hidden bg-canvas">
    <AtmosphericBackground variant="closing" />
    <div
      aria-hidden
      className="auth-background-shade pointer-events-none absolute inset-0"
    />
    <div
      className={cn(
        "relative z-10 flex min-h-dvh flex-col items-center px-6 py-16",
        {
          "justify-center": align === "center",
          "justify-start pt-20 md:pt-24": align === "start",
        }
      )}
    >
      <div
        className={cn("w-full max-w-[22rem]", {
          "flex flex-1 flex-col": align === "start",
        })}
      >
        <Brand
          // oxlint-disable-next-line shadcn/no-restyle -- Auth keeps the shared brand size centered above the form.
          className="mx-auto mb-8 h-6 w-24 text-fg"
          variant="combination"
        />
        <Text as="h1" className="text-center" size="title" weight="medium">
          {title}
        </Text>
        {children}
        <nav
          aria-label="Legal"
          className="mt-10 flex justify-center gap-5 text-caption text-muted-fg"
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
        </nav>
      </div>
    </div>
  </main>
);
