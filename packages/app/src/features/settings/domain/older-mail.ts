import { OLDER_MAIL_MAX_EMAILS } from "@quieter/mail/search";
import type { RouterInputs, RouterOutputs } from "@quieter/orpc";

export type OlderMail = RouterOutputs["search"]["olderMail"];
type Quote = RouterOutputs["search"]["previewOlderMail"];
export type OlderMailPreview = Quote & {
  truncated: boolean;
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
  const choice = quote.choices.find(
    (option) =>
      features.includes(option.feature) &&
      option.estimates[option.feature].count > 0
  );
  const estimates = { ...quote.estimates };
  for (const group of choice?.groups ?? []) {
    if (group.features.some((feature) => features.includes(feature))) {
      count += group.count;
    }
  }
  for (const feature of features) {
    if (choice !== undefined) {
      estimates[feature] = choice.estimates[feature];
    }
    high += estimates[feature].high;
    low += estimates[feature].low;
  }
  return {
    ...quote,
    count,
    estimates,
    high,
    low,
    truncated:
      choice?.truncated ??
      quote.choices.some(
        (option) => features.includes(option.feature) && option.truncated
      ),
  };
};
export type OlderMailRun = NonNullable<OlderMail["run"]>;
export type OlderMailFeature = keyof OlderMail["coverage"];
export type OlderMailDays = RouterInputs["search"]["startOlderMail"]["days"];
export type OlderMailChange = Pick<
  RouterInputs["search"]["changeOlderMail"],
  "action" | "additional"
>;
export type OlderMailReview = {
  days: OlderMailDays;
  features: OlderMailFeature[];
};

export { OLDER_MAIL_MAX_EMAILS } from "@quieter/mail/search";
export const OLDER_MAIL_DAYS = [
  7, 30, 90,
] as const satisfies readonly OlderMailDays[];

export const OLDER_MAIL_FEATURES = [
  { key: "search", title: "Related email search" },
  { key: "importance", title: "Important mail" },
  {
    description: "Adds labels to past emails",
    key: "autoLabel",
    requiresAutomationAccess: true,
    title: "Auto-label",
  },
] as const satisfies readonly {
  description?: string;
  key: OlderMailFeature;
  requiresAutomationAccess?: boolean;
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
  end,
  processed,
  start,
  volume,
}: {
  count: number;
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
  let left =
    count >= OLDER_MAIL_MAX_EMAILS ? processed : (processed / count) * total;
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

/** The most a run can spend without passing the team limit or the balance. */
export const getOlderMailBudget = ({
  remaining,
  teamRemaining,
}: Pick<OlderMail, "remaining" | "teamRemaining">) =>
  floorToCents(Math.min(teamRemaining, remaining ?? teamRemaining));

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
