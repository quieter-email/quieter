import geistLatin from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import type { WaitlistOutcome } from "@quieter/app/lib/waitlist-outcome";
import { createFileRoute } from "@tanstack/react-router";

import { HomePage } from "#/features/home/components/home-page";

type HomeSearch = {
  retryAfter?: number;
  source?: "closing" | "hero";
  waitlist?: "closed" | "failed" | "invalid" | "joined" | "limited";
};

// oxlint-disable-next-line eslint/sort-keys -- Router infers search types before reading route consumers.
export const Route = createFileRoute("/home")({
  validateSearch: (search): HomeSearch => {
    const { retryAfter, waitlist } = search;
    const retrySeconds =
      typeof retryAfter === "number" ||
      (typeof retryAfter === "string" && /^\d+$/u.test(retryAfter))
        ? Number(retryAfter)
        : 0;
    return {
      retryAfter:
        waitlist === "limited" &&
        Number.isInteger(retrySeconds) &&
        retrySeconds > 0 &&
        retrySeconds <= 3600
          ? retrySeconds
          : undefined,
      source:
        search.source === "closing" || search.source === "hero"
          ? search.source
          : undefined,
      waitlist:
        waitlist === "closed" ||
        waitlist === "failed" ||
        waitlist === "invalid" ||
        waitlist === "joined" ||
        waitlist === "limited"
          ? waitlist
          : undefined,
    };
  },
  component: HomeRoutePage,
  head: () => ({
    links: [
      {
        as: "font",
        crossOrigin: "anonymous",
        href: geistLatin,
        rel: "preload",
        type: "font/woff2",
      },
      {
        href: "https://quieter.email/home",
        rel: "canonical",
      },
    ],
    meta: [
      { title: "quieter | Email, without the noise." },
      {
        content:
          "Bring your Gmail or share an inbox on your own domain. Send mail from your product with the API, SDK or MCP.",
        name: "description",
      },
      {
        content: "https://quieter.email/home",
        property: "og:url",
      },
    ],
  }),
});

function HomeRoutePage() {
  const { retryAfter, source, waitlist } = Route.useSearch();
  let outcome: WaitlistOutcome | undefined;
  if (waitlist === "limited") {
    outcome = {
      retryAfter: retryAfter === undefined ? null : String(retryAfter),
      status: "limited",
    };
  } else if (waitlist !== undefined) {
    outcome = { status: waitlist === "joined" ? "accepted" : waitlist };
  }
  return (
    <HomePage
      closingOutcome={source === "closing" ? outcome : undefined}
      heroOutcome={source === "closing" ? undefined : outcome}
    />
  );
}
