import type { RouterInputs, RouterOutputs } from "@quieter/orpc";

export type OlderMail = RouterOutputs["search"]["olderMail"];
type Quote = RouterOutputs["search"]["previewOlderMail"];
export type OlderMailPreview = Quote & {
  truncated: boolean;
  size: number;
  total: number | null;
  count: number;
  low: number;
  high: number;
};
export const priceOlderMail = (
  quote: Quote,
  features: OlderMailFeature[]
): OlderMailPreview => {
  let count = 0;
  let high = 0;
  let low = 0;
  const choice = quote.choices.find((option) =>
    features.includes(option.feature)
  );
  const estimates = { ...quote.estimates };
  for (const { feature } of quote.choices) {
    const combined = quote.choices.find(
      (option) =>
        option.feature === feature || features.includes(option.feature)
    );
    if (combined) {
      estimates[feature] = combined.estimates[feature];
    }
  }
  for (const group of choice?.groups ?? []) {
    if (group.features.some((feature) => features.includes(feature))) {
      count += group.count;
    }
  }
  for (const feature of features) {
    high += estimates[feature].high;
    low += estimates[feature].low;
  }
  return {
    ...quote,
    count,
    estimates,
    high,
    low,
    size: choice?.size ?? 0,
    total: choice?.total ?? null,
    truncated: choice?.truncated ?? false,
  };
};
export type OlderMailRun = NonNullable<OlderMail["run"]>;
export type OlderMailFeature = keyof OlderMail["coverage"];
export type OlderMailRange = RouterInputs["search"]["startOlderMail"]["range"];
export type OlderMailFunding = RouterOutputs["search"]["olderMailFunding"];
export type OlderMailChange = Pick<
  RouterInputs["search"]["changeOlderMail"],
  "action" | "additional" | "funding"
>;
export type OlderMailReview = {
  range: OlderMailRange;
  features: OlderMailFeature[];
};

export const validOlderMailRange = (range: OlderMailRange, now: Date) => {
  if (typeof range !== "object") {
    return true;
  }
  return "since" in range
    ? range.since >= 0 && range.since < now.getTime()
    : Number.isSafeInteger(range.newest) && range.newest > 0;
};
export const OLDER_MAIL_DAYS = [
  7, 30, 90,
] as const satisfies readonly OlderMailRange[];

export const OLDER_MAIL_FEATURES = [
  { key: "search", title: "Related email search" },
  { key: "importance", title: "Important mail" },
  {
    description: "Labels past inbox emails. Stopping won’t remove labels.",
    key: "autoLabel",
    title: "Auto-label",
  },
] as const satisfies readonly {
  description?: string;
  key: OlderMailFeature;
  title: string;
}[];

const dayMs = 24 * 60 * 60 * 1000;

export const getDateDaysAgo = (now: Date, daysAgo: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);

/** The bar holding a date. Bars are 24-hour buckets that end now. */
export const getVolumeIndex = (
  volume: readonly number[],
  now: Date,
  date: Date
) => {
  const daysAgo = Math.floor((now.getTime() - date.getTime()) / dayMs);
  return Math.min(volume.length - 1, Math.max(0, volume.length - 1 - daysAgo));
};

/**
 * Estimates the oldest day reached after processing a number of emails, newest
 * first. The daily counts can include emails a run skips, so they only set the
 * proportions unless the run was cut off at the email limit.
 */
export const estimateReachIndex = ({
  count,
  partial,
  end,
  processed,
  start,
  volume,
}: {
  count: number;
  partial: boolean;
  end: number;
  processed: number;
  start: number;
  volume: readonly number[];
}) => {
  if (processed <= 0 || count <= 0) {
    return end;
  }
  let total = 0;
  for (const emails of volume.slice(start, end)) {
    total += emails;
  }
  let left = partial ? processed : (processed / count) * total;
  for (let index = end - 1; index > start; index -= 1) {
    left -= volume[index] ?? 0;
    if (left <= 0) {
      return index;
    }
  }
  return start;
};

export const floorToCents = (dollars: number) =>
  Math.max(0, Math.floor(dollars * 100 + 1e-6) / 100);

export const ceilToCents = (dollars: number) =>
  Math.ceil(dollars * 100 - 1e-6) / 100;

const moneyFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  style: "currency",
});

export const formatMoney = (dollars: number) =>
  dollars > 0 && dollars < 0.01 ? "<$0.01" : moneyFormatter.format(dollars);

/** Rounds outward so the shown range never understates the estimate. */
export const formatMoneyRange = ({
  high,
  low,
}: {
  high: number;
  low: number;
}) => {
  const from = moneyFormatter.format(floorToCents(low));
  const to = moneyFormatter.format(ceilToCents(high));
  return from === to ? to : `${from}–${to}`;
};

export const formatEmails = (count: number) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? "email" : "emails"}`;

const dayFormatter = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
});

export const formatDay = (date: Date) => dayFormatter.format(date);
export const formatHistoryDate = (date: Date) =>
  date.toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
