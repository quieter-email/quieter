"use client";

import { useHeadlessConsentUI, useTranslations } from "@c15t/react/headless";
import { PublicSiteLink } from "@quieter/app/components/public-site-link";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";

export const ConsentBanner = ({ sticky = false }: { sticky?: boolean }) => {
  const translations = useTranslations();
  const { banner, openDialog, performBannerAction } = useHeadlessConsentUI();

  if (!banner.isVisible) {
    return null;
  }

  return (
    <section
      aria-label="Cookie consent"
      className={cn("bottom-0 z-50 bg-section shadow-elevation", {
        "fixed inset-x-0": !sticky,
        sticky,
      })}
    >
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="min-w-0 space-y-1">
          <p className="text-body font-medium text-fg">
            {translations.cookieBanner.title}
          </p>
          <p className="text-body/6 text-muted-fg">
            {translations.cookieBanner.description}
          </p>
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-muted-fg">
            <PublicSiteLink
              className="rounded-sm underline underline-offset-2 hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
              href="/privacy"
            >
              Privacy Policy
            </PublicSiteLink>
            <PublicSiteLink
              className="rounded-sm underline underline-offset-2 hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
              href="/cookies"
            >
              Cookie Policy
            </PublicSiteLink>
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            onClick={() => {
              void performBannerAction("reject");
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            {translations.common.rejectAll}
          </Button>
          <Button
            onClick={openDialog}
            size="sm"
            type="button"
            variant="outline"
          >
            {translations.common.customize}
          </Button>
          <Button
            onClick={() => {
              void performBannerAction("accept");
            }}
            size="sm"
            type="button"
          >
            {translations.common.acceptAll}
          </Button>
        </div>
      </div>
    </section>
  );
};
