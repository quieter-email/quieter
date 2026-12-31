"use client";

import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Input } from "@quieter/ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "@quieter/ui/number-field";
import { Separator } from "@quieter/ui/separator";
import {
  SettingsCard,
  SettingsRowText,
  SettingsSectionLayout,
  settingsSurfaceVariants,
} from "@quieter/ui/settings-layout";
import { Skeleton } from "@quieter/ui/skeleton";
import { Text } from "@quieter/ui/text";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { AnimatePresence, domAnimation, LazyMotion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import {
  ceilToCents,
  estimateReachIndex,
  floorToCents,
  formatDay,
  formatEmails,
  formatHistoryDate,
  formatMoney,
  formatMoneyRange,
  getDateDaysAgo,
  getVolumeIndex,
  OLDER_MAIL_DAYS,
  OLDER_MAIL_FEATURES,
  validOlderMailRange,
} from "../domain/older-mail";
import type {
  OlderMail,
  OlderMailChange,
  OlderMailFunding,
  OlderMailPreview,
  OlderMailReview,
  OlderMailRun,
} from "../domain/older-mail";
import { OlderMailChart } from "./older-mail-chart";
import type { OlderMailChartParts } from "./older-mail-chart";
import { useOlderMailFunding } from "./use-older-mail";

const DEFAULT_REVIEW: OlderMailReview = { features: ["search"], range: 30 };
const DEFAULT_MAX = 1;
const MONEY_STEP = 0.25;
const MIN_SPEND = 0.01;
const formClassName =
  "flex flex-col gap-4 px-4 pt-1 pb-4 @md:gap-5 @md:px-6 @md:pb-6";

export type OlderMailPreviewState = {
  data: OlderMailPreview | undefined;
  /** Shown in place of the cost when the preview failed. */
  error: string | null;
  isUpdating: boolean;
  onRetry: () => void;
};

export type OlderMailSettingsProps = {
  data: OlderMail;
  now: Date;
  onChange: (change: OlderMailChange) => void;
  onReviewChange: (review: OlderMailReview | null) => void;
  onStart: (max: number, funding: OlderMailFunding) => void;
  pendingAction: OlderMailChange["action"] | "start" | null;
  preview: OlderMailPreviewState;
  /** The choices being reviewed, or null while the review is closed. */
  review: OlderMailReview | null;
};

const MoneyField = ({
  disabled,
  label,
  onChange,
  value,
}: {
  disabled: boolean;
  label: string;
  onChange: (value: number | null) => void;
  value: number | null;
}) => (
  <NumberField
    className="w-40 shrink-0 @max-sm:w-full @md:w-44"
    disabled={disabled}
    format={{
      currency: "USD",
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
      style: "currency",
    }}
    min={MIN_SPEND}
    onValueChange={onChange}
    step={MONEY_STEP}
    value={value}
  >
    <NumberFieldGroup>
      <NumberFieldDecrement />
      <NumberFieldInput aria-label={label} />
      <NumberFieldIncrement />
    </NumberFieldGroup>
  </NumberField>
);

const DetailLine = ({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) => (
  <div className="flex justify-between gap-4 text-caption/5 tabular-nums">
    <span className="min-w-0 text-muted-fg">{label}</span>
    <span className="shrink-0 text-fg">{children}</span>
  </div>
);

const FundingDetails = ({
  data,
  amount,
  quote,
  estimate,
  approvedAdded,
}: {
  data: OlderMail;
  amount: number | null;
  quote: ReturnType<typeof useOlderMailFunding>;
  estimate?: { high: number; low: number };
  approvedAdded?: number;
}) => {
  const funding = quote.data;
  if (amount === null || amount <= 0) {
    return null;
  }
  if (quote.error) {
    return (
      <div className="flex items-center justify-between gap-2">
        <p role="alert" className="text-caption text-destructive">
          {quote.error}
        </p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            void quote.retry();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (!funding) {
    return <Skeleton className="h-5 w-full" />;
  }
  if (
    !funding.approved &&
    data.run?.state === "limit" &&
    data.run.spent < data.run.max
  ) {
    return (
      <output className="text-caption/5 text-muted-fg">
        There aren’t enough credits to resume. Check the team’s spending
        settings or try again after a refill.
      </output>
    );
  }
  if (!funding.approved) {
    return (
      <output className="text-caption/5 text-muted-fg">
        {funding.available === null
          ? "This exceeds the team’s available credits. Try a lower amount."
          : `${formatMoney(floorToCents(funding.available))} available for this team. Choose a lower maximum or check your credit settings.`}
      </output>
    );
  }
  const { auto } = funding;
  const added = funding.added / 100_000_000;
  const included = amount - added;
  const range = (limit: number, offset: number) => {
    if (!estimate) {
      return formatMoney(limit);
    }
    const bound = (value: number) =>
      Math.min(limit, Math.max(0, value - offset));
    return formatMoneyRange({
      high: bound(estimate.high),
      low: bound(estimate.low),
    });
  };
  let available = "Team credits";
  if (data.unlimited) {
    available = "Unlimited plan";
  } else if (funding.available !== null) {
    available = `${formatMoney(floorToCents(funding.available))} available`;
  }
  return (
    <div className="flex flex-col gap-1">
      <DetailLine label={`Paid by ${data.teamName}`}>{available}</DetailLine>
      {!data.unlimited &&
        (added > 0 ? (
          <>
            {included > 0 && (
              <DetailLine
                label={
                  estimate
                    ? "Estimated from included balance"
                    : "From included balance"
                }
              >
                {range(included, 0)}
              </DetailLine>
            )}
            <DetailLine
              label={
                estimate ? "Estimated from added credits" : "From added credits"
              }
            >
              {range(added, included)}
            </DetailLine>
            {estimate &&
              estimate.high < amount &&
              approvedAdded === undefined && (
                <p className="text-caption/5 text-muted-fg">
                  At your maximum, up to {formatMoney(ceilToCents(added))} can
                  come from added credits.
                </p>
              )}
          </>
        ) : (
          <p className="text-caption/5 text-muted-fg">
            The included balance currently covers this amount.
          </p>
        ))}
      {auto && (
        <p className="text-caption/5 text-muted-fg">
          {auto.amount !== null && auto.threshold !== null
            ? `Below ${formatMoney(auto.threshold)}, your account may automatically buy ${formatMoney(auto.amount)} in credits. This charge is separate from the run maximum.`
            : "This may trigger a separate automatic top-up charge for the billing owner."}
        </p>
      )}
    </div>
  );
};

const FeatureChoices = ({
  onReviewChange,
  preview,
  review,
}: {
  onReviewChange: (review: OlderMailReview) => void;
  preview: OlderMailPreview | undefined;
  review: OlderMailReview;
}) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      {OLDER_MAIL_FEATURES.map((feature) => {
        const inputId = `${id}-${feature.key}`;
        const unavailable =
          (feature.key === "search" && preview?.searchSetupPending === true) ||
          (feature.key === "importance" &&
            preview?.importanceEnabled === false) ||
          (feature.key === "autoLabel" && preview?.hasLabels === false);
        const checked = !unavailable && review.features.includes(feature.key);
        const estimate = preview?.estimates[feature.key];
        let detail: string | undefined =
          "description" in feature ? feature.description : undefined;
        let price = <Skeleton className="my-1 h-3 w-20" />;
        if (unavailable) {
          detail = {
            autoLabel: "Enable a label for automatic labeling first.",
            importance: "Turn on Important mail first.",
            search:
              "Free search setup is in progress. This option will be available when it finishes.",
          }[feature.key];
          price = <span />;
        } else if (estimate !== undefined) {
          const emptyPrice =
            preview?.truncated === true
              ? "None in this batch"
              : "Nothing to add";
          price = (
            <span
              className={cn(
                "shrink-0 tabular-nums",
                checked ? "text-fg" : "text-muted-fg"
              )}
            >
              {estimate.count === 0 ? emptyPrice : formatMoneyRange(estimate)}
            </span>
          );
        }
        return (
          <div
            className="flex items-start gap-2.5 text-body-sm/5"
            key={feature.key}
          >
            <span className="flex h-5 items-center">
              <Checkbox
                checked={checked}
                disabled={unavailable}
                id={inputId}
                onCheckedChange={(next) => {
                  onReviewChange({
                    ...review,
                    features: OLDER_MAIL_FEATURES.map(({ key }) => key).filter(
                      (key) =>
                        key === feature.key
                          ? next
                          : review.features.includes(key)
                    ),
                  });
                }}
              >
                <CheckboxIndicator />
              </Checkbox>
            </span>
            <label className="min-w-0 flex-1 text-fg" htmlFor={inputId}>
              {feature.title}
              {detail !== undefined && (
                <span className="block text-caption/5 text-muted-fg">
                  {detail}
                </span>
              )}
            </label>
            {price}
          </div>
        );
      })}
    </div>
  );
};

const ReviewForm = ({
  data,
  max,
  onMaxChange,
  onReviewChange,
  onStart,
  pendingAction,
  preview,
  reachDate,
  review,
}: Pick<
  OlderMailSettingsProps,
  "data" | "onReviewChange" | "onStart" | "pendingAction" | "preview"
> & {
  max: number | null;
  onMaxChange: (max: number | null) => void;
  reachDate: Date | null;
  review: OlderMailReview;
}) => {
  const estimate = preview.data;
  const empty = review.features.length === 0;
  const [approvedAdded, setApprovedAdded] = useState(0);
  const allowAddedId = useId();
  const quote = useOlderMailFunding(data.mailboxId, max);
  const funding = quote.data;
  const multi = estimate?.truncated === true;
  const firstBatchOnly = multi && estimate.total === null;
  const flexible =
    multi && funding !== undefined && funding.flexibleAdded > funding.added;
  const useAdded = flexible && approvedAdded === funding.flexibleAdded;
  let maxDescription = "Pauses at this amount, even if unfinished.";
  if (max === null) {
    maxDescription = "Enter the most you want to spend.";
  } else if (estimate && max < estimate.low && reachDate === null) {
    maxDescription = firstBatchOnly
      ? "This will likely pause during the first batch."
      : "This will likely pause before finishing.";
  } else if (multi) {
    maxDescription =
      "One maximum covers all batches. Processing pauses at this amount.";
  } else if (!empty && estimate !== undefined && reachDate !== null) {
    const day = formatDay(reachDate);
    maxDescription =
      max < estimate.low
        ? `Estimated to reach about ${day}, then pauses for you to decide.`
        : `May pause around ${day} for you to decide.`;
  }
  const startLabel =
    data.unlimited || max === null
      ? "Include older mail"
      : `Start with ${formatMoney(max)} max`;
  let cost: ReactNode = <Skeleton className="h-5 w-28" />;
  if (empty) {
    cost = formatMoney(0);
  } else if (estimate !== undefined) {
    cost = formatMoneyRange(estimate);
  }

  return (
    <div className={formClassName}>
      <FeatureChoices
        onReviewChange={onReviewChange}
        preview={preview.data}
        review={review}
      />
      <Separator />
      <div className="flex flex-col gap-4">
        {preview.error === null ? (
          <div className="flex min-h-6.5 items-center justify-between gap-4">
            <span className="text-body-sm text-fg">
              {firstBatchOnly ? "First batch estimate" : "Estimated cost"}
            </span>
            <span
              className={cn("tabular-nums transition-opacity", {
                "opacity-60": preview.isUpdating && !empty,
              })}
            >
              <Text as="span" size="title" weight="medium">
                {cost}
              </Text>
            </span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-4">
            <p className="min-w-0 text-caption/5 text-destructive" role="alert">
              {preview.error}
            </p>
            <Button
              onClick={() => {
                preview.onRetry();
              }}
              pending={preview.isUpdating}
              size="sm"
              variant="secondary"
            >
              Try again
            </Button>
          </div>
        )}
        {!data.unlimited && (
          <div className="flex items-center justify-between gap-4 @max-sm:flex-col @max-sm:items-stretch @max-sm:gap-2">
            <SettingsRowText className="flex-1" title="Max to spend">
              {maxDescription}
            </SettingsRowText>
            <MoneyField
              disabled={pendingAction !== null}
              label="Max to spend"
              onChange={onMaxChange}
              value={max}
            />
          </div>
        )}
        {!data.unlimited &&
          estimate &&
          !firstBatchOnly &&
          max !== null &&
          max < estimate.high && (
            <Button
              className="self-end"
              disabled={pendingAction !== null}
              variant="secondary"
              size="sm"
              onClick={() => {
                onMaxChange(ceilToCents(estimate.high));
              }}
            >
              Set max to {formatMoney(ceilToCents(estimate.high))}
            </Button>
          )}
        <FundingDetails
          data={data}
          quote={quote}
          amount={max}
          estimate={firstBatchOnly ? undefined : estimate}
          approvedAdded={useAdded ? approvedAdded : undefined}
        />
        {flexible && (
          <div className="flex items-start gap-2 text-caption/5">
            <Checkbox
              id={allowAddedId}
              checked={useAdded}
              disabled={pendingAction !== null}
              onCheckedChange={(checked) => {
                setApprovedAdded(checked ? funding.flexibleAdded : 0);
              }}
            >
              <CheckboxIndicator />
            </Checkbox>
            <label htmlFor={allowAddedId}>
              If the included balance runs low, allow up to{" "}
              {formatMoney(ceilToCents(funding.flexibleAdded / 100_000_000))}{" "}
              from added credits within this maximum.
            </label>
          </div>
        )}
        {multi && !data.unlimited && (
          <p className="text-caption/5 text-muted-fg">
            If your billing period ends first, you’ll need to review the
            remaining mail.
          </p>
        )}
      </div>
      <ActionFooter className="@max-sm:*:basis-full">
        <Button
          disabled={pendingAction !== null}
          onClick={() => {
            onReviewChange(null);
          }}
          variant="secondary"
        >
          Cancel
        </Button>
        <Button
          disabled={
            empty ||
            estimate === undefined ||
            (estimate.count === 0 && !estimate.truncated) ||
            preview.error !== null ||
            preview.isUpdating ||
            quote.data?.approved !== true ||
            max === null ||
            max < MIN_SPEND ||
            pendingAction !== null
          }
          onClick={() => {
            if (max !== null && quote.data?.approved === true) {
              onStart(
                max,
                useAdded ? { ...quote.data, added: approvedAdded } : quote.data
              );
            }
          }}
          pending={pendingAction === "start"}
        >
          {startLabel}
        </Button>
      </ActionFooter>
    </div>
  );
};

const ExtendForm = ({
  data,
  onChange,
  pendingAction,
  run,
}: Pick<OlderMailSettingsProps, "data" | "onChange" | "pendingAction"> & {
  run: OlderMailRun;
}) => {
  const remaining =
    Math.round((run.max - run.spent) * 100_000_000) / 100_000_000;
  const extend = remaining <= 0;
  let toFinish = ceilToCents(Math.max(0, (run.estimatedHigh ?? 0) - run.spent));
  if (!run.hasMore && run.processed > 0) {
    toFinish = ceilToCents(
      (run.spent / run.processed) * (run.count - run.processed)
    );
  }
  const [draft, setDraft] = useState<number | null>(toFinish || DEFAULT_MAX);
  const amount = extend ? draft : remaining;
  const quote = useOlderMailFunding(data.mailboxId, amount);
  const action = extend ? "extend" : "resume";
  return (
    <div className={formClassName}>
      <Separator />
      {extend ? (
        <div className="flex items-center justify-between gap-4 @max-sm:flex-col @max-sm:items-stretch @max-sm:gap-2">
          <SettingsRowText className="flex-1" title="Add to your max">
            {toFinish > 0
              ? `About ${formatMoney(toFinish)} more to finish.`
              : "Choose how much more this can spend."}
          </SettingsRowText>
          <MoneyField
            disabled={pendingAction !== null}
            label="Add to your max"
            onChange={setDraft}
            value={draft}
          />
        </div>
      ) : (
        <SettingsRowText title="Keep your current maximum">
          {formatMoney(remaining)} left to spend. Review where it will come from
          before resuming.
        </SettingsRowText>
      )}
      <FundingDetails data={data} amount={amount} quote={quote} />
      <ActionFooter className="@max-sm:*:basis-full">
        <Button
          disabled={pendingAction !== null}
          onClick={() => {
            onChange({ action: "stop" });
          }}
          variant="secondary"
        >
          Stop here
        </Button>
        <Button
          disabled={
            quote.data?.approved !== true ||
            amount === null ||
            pendingAction !== null
          }
          pending={pendingAction === action}
          onClick={() => {
            if (amount !== null && quote.data?.approved === true) {
              onChange({
                action,
                additional: extend ? amount : undefined,
                funding: quote.data,
              });
            }
          }}
        >
          {extend && amount !== null
            ? `Raise max to ${formatMoney(run.max + amount)}`
            : "Resume"}
        </Button>
      </ActionFooter>
    </div>
  );
};

const listFormatter = new Intl.ListFormat("en-US");

const getRunParts = (
  run: OlderMailRun,
  volume: readonly number[],
  now: Date
): OlderMailChartParts => {
  const end = getVolumeIndex(volume, now, run.startedAt) + 1;
  const start = Math.max(
    0,
    end - (typeof run.range === "number" ? run.range : volume.length)
  );
  const reach =
    run.state === "done" && !run.truncated
      ? start
      : estimateReachIndex({
          count: run.count,
          end,
          partial: run.hasMore || run.truncated,
          processed: run.processed,
          start,
          volume,
        });
  const ended = run.state === "done" || run.state === "stopped";
  return {
    included: reach,
    planned: ended ? reach : start,
    range: ended ? reach : start,
  };
};

const getRunText = (
  run: OlderMailRun,
  data: OlderMail,
  reachDate: Date,
  now: Date
) => {
  const progress = run.hasMore
    ? `${formatEmails(run.processed)} reviewed so far`
    : `${run.processed.toLocaleString("en-US")} of ${formatEmails(run.count)}`;
  const reach =
    typeof run.range === "number" && !run.hasMore && run.processed > 0
      ? `${progress}, back to about ${formatDay(reachDate)}`
      : progress;
  const paid =
    run.added > 0
      ? `${formatMoney(run.spent)} used, including ${formatMoney(run.added)} from added credits.`
      : `${formatMoney(run.spent)} used.`;
  const spent = data.unlimited
    ? "Covered by the unlimited plan."
    : `${formatMoney(run.spent)} of the ${formatMoney(run.max)} max used.`;
  if (
    data.canManage &&
    !run.canResume &&
    ["paused", "limit", "failed"].includes(run.state)
  ) {
    return {
      description: run.needsReview
        ? "Billing changed. Stop here and review a new run to continue."
        : "Only the person who started this can resume it. You can stop here and keep completed work.",
      title: `Paused at ${progress}`,
    };
  }
  switch (run.state) {
    case "running": {
      return {
        description: `${spent} Work already started can finish after you pause.`,
        title: reach,
      };
    }
    case "paused": {
      return {
        description: `${spent} Nothing restarts by itself.`,
        title: `Paused at ${progress}`,
      };
    }
    case "limit": {
      const title =
        run.spent < run.max
          ? "Paused because the available credits changed"
          : `Paused at the ${formatMoney(run.max)} max`;
      return { description: `${reach}. ${paid}`, title };
    }
    case "failed": {
      return {
        description: `${spent} Resume to try again, or stop here and keep what is done.`,
        title: `A problem paused this at ${progress}`,
      };
    }
    case "stopped": {
      return {
        description: `${paid} Emails already processed stay included.`,
        title: `Stopped at ${progress}`,
      };
    }
    case "done": {
      const features = listFormatter.format(
        OLDER_MAIL_FEATURES.filter(({ key }) => run.features.includes(key)).map(
          (feature) => feature.title
        )
      );
      let title =
        typeof run.range === "number"
          ? `Finished reviewing the last ${run.range} days`
          : "Finished reviewing older mail";
      if (run.range === "all") {
        title = "Finished reviewing all mail";
      } else if (typeof run.range === "object") {
        title =
          "since" in run.range
            ? `Finished reviewing mail since ${formatHistoryDate(new Date(run.range.since))}`
            : `Finished reviewing up to ${formatEmails(run.range.newest)}`;
      } else if (run.truncated) {
        title = `Included ${formatEmails(run.count)}, newest first`;
      } else if (formatDay(run.startedAt) !== formatDay(now)) {
        title = `Mail since ${formatDay(reachDate)} is included`;
      }
      return {
        description: `${formatEmails(run.count)} for ${features}. ${paid}`,
        title,
      };
    }
    default: {
      throw new Error("Unknown older mail status.");
    }
  }
};

const getIdleText = (data: OlderMail, now: Date) => {
  const since = data.coverage.search;
  if (since === null) {
    return {
      description:
        "Search setup includes up to 200 emails from the previous 7 days at no cost.",
      title: "Choose how far back to go",
    };
  }
  const day = formatHistoryDate(since);
  let count = 0;
  for (const emails of data.volume.slice(
    getVolumeIndex(data.volume, now, since)
  )) {
    count += emails;
  }
  return {
    description: `${count > 0 ? `About ${formatEmails(count)}. ` : ""}Choose older emails to include.`,
    title: `Oldest searchable email from ${day}`,
  };
};

const getReviewText = (
  { data, error }: Pick<OlderMailPreviewState, "data" | "error">,
  unlimited: boolean
) => {
  if (error !== null) {
    return "Could not count these emails.";
  }
  if (data === undefined) {
    return "Counting emails…";
  }
  if (data.searchSetupPending && data.count === 0 && !data.truncated) {
    return "Choose another feature while search is being set up.";
  }
  if (data.truncated) {
    if (data.total !== null) {
      return `About ${formatEmails(data.total)}, newest first. Already processed emails are skipped.`;
    }
    if (unlimited) {
      return "All batches are covered by your plan.";
    }
    return `The total is unknown. Prices cover the newest ${formatEmails(data.size)}. Older batches continue within your maximum.`;
  }
  if (data.count === 0) {
    return "Nothing to add in this range";
  }
  return `${formatEmails(data.count)}, newest first${data.estimatedVolume && data.volume.length > 0 ? ". Daily amounts are estimated." : ""}`;
};

const getReviewParts = ({
  data,
  max,
  now,
  preview,
  review,
  volume,
}: {
  data: OlderMail;
  max: number | null;
  now: Date;
  preview: OlderMailPreview | undefined;
  review: OlderMailReview;
  volume: readonly number[];
}): OlderMailChartParts => {
  const range = Math.max(
    0,
    volume.length -
      (typeof review.range === "number" ? review.range : volume.length)
  );
  let included = review.features.length === 0 ? volume.length : 0;
  for (const feature of review.features) {
    const since = data.coverage[feature];
    included = Math.max(
      included,
      since === null ? volume.length : getVolumeIndex(volume, now, since)
    );
  }
  let planned = range;
  if (review.features.length === 0) {
    planned = volume.length;
  } else if (preview !== undefined) {
    const share = max !== null && max < preview.high ? max / preview.high : 1;
    planned =
      share < 1 || preview.truncated
        ? estimateReachIndex({
            count: preview.count,
            end: volume.length,
            partial: preview.truncated,
            processed: preview.count * share,
            start: range,
            volume,
          })
        : range;
  }
  return { included, planned, range };
};

const localDate = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);

const RangePicker = ({
  review,
  now,
  disabled,
  onChange,
}: {
  review: OlderMailReview;
  now: Date;
  disabled: boolean;
  onChange: (review: OlderMailReview) => void;
}) => {
  const { range } = review;
  const custom = typeof range === "object";
  const setRange = (value: OlderMailReview["range"]) => {
    onChange({ ...review, range: value });
  };
  const since = () => {
    setRange({ since: getDateDaysAgo(now, 365).getTime() });
  };
  return (
    <div className="flex flex-col gap-3">
      <ToggleGroup
        aria-label="How far back"
        className="w-full flex-wrap"
        disabled={disabled}
        onValueChange={([value]) => {
          if (value === "custom") {
            since();
            return;
          }
          if (value === "all") {
            setRange("all");
            return;
          }
          const preset = OLDER_MAIL_DAYS.find((days) => String(days) === value);
          if (preset !== undefined) {
            setRange(preset);
          }
        }}
        value={[custom ? "custom" : String(range)]}
      >
        {OLDER_MAIL_DAYS.map((days) => (
          <Toggle className="flex-1" key={days} value={String(days)}>
            {days} days
          </Toggle>
        ))}
        <Toggle className="flex-1" value="custom">
          Custom
        </Toggle>
        <Toggle className="flex-1" value="all">
          All mail
        </Toggle>
      </ToggleGroup>
      {custom && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup
            aria-label="Custom range"
            disabled={disabled}
            onValueChange={([value]) => {
              if (value === "since") {
                since();
              }
              if (value === "newest") {
                setRange({ newest: 1000 });
              }
            }}
            value={["since" in range ? "since" : "newest"]}
          >
            <Toggle value="since">Since date</Toggle>
            <Toggle value="newest">Newest emails</Toggle>
          </ToggleGroup>
          {"since" in range ? (
            <Input
              aria-label="Start date"
              className="w-44"
              disabled={disabled}
              type="date"
              min="1970-01-01"
              max={localDate(now)}
              value={
                Number.isFinite(range.since)
                  ? localDate(new Date(range.since))
                  : ""
              }
              onChange={(event) => {
                setRange({
                  since: new Date(
                    `${event.currentTarget.value}T00:00:00`
                  ).getTime(),
                });
              }}
            />
          ) : (
            <Input
              aria-label="Maximum emails"
              className="w-44"
              type="number"
              disabled={disabled}
              min={1}
              step={1}
              inputMode="numeric"
              value={Number.isFinite(range.newest) ? range.newest : ""}
              onChange={(event) => {
                setRange({ newest: event.currentTarget.valueAsNumber });
              }}
            />
          )}
        </div>
      )}
    </div>
  );
};

const OlderMailPanel = ({
  data,
  now,
  onChange,
  onReviewChange,
  onStart,
  pendingAction,
  preview,
  review,
}: OlderMailSettingsProps) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const [maxDraft, setMaxDraft] = useState<number | null>(DEFAULT_MAX);
  const { run } = data;
  const reviewing = review !== null;
  const wasReviewing = useRef(reviewing);
  useEffect(() => {
    if (wasReviewing.current !== reviewing) {
      wasReviewing.current = reviewing;
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [reviewing]);

  const max = maxDraft === null ? null : floorToCents(maxDraft);
  const volume =
    reviewing && preview.data !== undefined && preview.data.volume.length > 0
      ? preview.data.volume
      : data.volume;
  const showChart = review
    ? typeof review.range === "number" && preview.data?.truncated !== true
    : !run || (typeof run.range === "number" && !run.hasMore);
  const getIndexDate = (index: number) =>
    getDateDaysAgo(now, volume.length - 1 - index);

  let parts: OlderMailChartParts;
  let text: { description: string; title: string };
  let reachDate: Date | null = null;
  if (review !== null) {
    parts = getReviewParts({
      data,
      max,
      now,
      preview: preview.data,
      review,
      volume,
    });
    text = {
      description: getReviewText(preview, data.unlimited),
      title: "How far back",
    };
    if (!validOlderMailRange(review.range, now)) {
      text.description =
        typeof review.range === "object" && "since" in review.range
          ? "Choose a start date in the past."
          : "Enter a whole number of emails above zero.";
    }
    if (
      showChart &&
      max !== null &&
      preview.data !== undefined &&
      max < preview.data.high
    ) {
      reachDate = getIndexDate(Math.min(parts.planned, volume.length - 1));
    }
  } else if (run === null) {
    const included =
      data.coverage.search === null
        ? volume.length
        : getVolumeIndex(volume, now, data.coverage.search);
    parts = { included, planned: included, range: included };
    text = getIdleText(data, now);
  } else {
    parts = getRunParts(run, volume, now);
    text = getRunText(
      run,
      data,
      getIndexDate(Math.min(parts.included, volume.length - 1)),
      now
    );
  }

  const busy = pendingAction !== null;
  let action: ReactNode = null;
  if (review !== null) {
    action = (
      <RangePicker
        review={review}
        now={now}
        disabled={busy}
        onChange={onReviewChange}
      />
    );
  } else if (data.canManage && run?.state === "running") {
    action = (
      <Button
        disabled={busy}
        onClick={() => {
          onChange({ action: "pause" });
        }}
        pending={pendingAction === "pause"}
        size="sm"
        variant="secondary"
      >
        Pause
      </Button>
    );
  } else if (
    data.canManage &&
    (run?.state === "paused" ||
      run?.state === "failed" ||
      (run?.state === "limit" && !run.canResume))
  ) {
    action = (
      <ActionFooter>
        <Button
          disabled={busy}
          onClick={() => {
            onChange({ action: "stop" });
          }}
          pending={pendingAction === "stop"}
          size="sm"
          variant="secondary"
        >
          Stop here
        </Button>
        {run.canResume && (
          <Button
            disabled={busy}
            onClick={() => {
              onChange({ action: "resume" });
            }}
            pending={pendingAction === "resume"}
            size="sm"
          >
            Resume
          </Button>
        )}
      </ActionFooter>
    );
  } else if (data.canManage && run?.state !== "limit") {
    action = (
      <Button
        className="w-full @md:w-auto"
        onClick={() => {
          setMaxDraft(DEFAULT_MAX);
          onReviewChange(DEFAULT_REVIEW);
        }}
        size="sm"
        variant="secondary"
      >
        Include older mail
      </Button>
    );
  }
  const inline = !reviewing && run?.state === "running";
  const extending = !reviewing && run?.state === "limit" && run.canResume;

  return (
    <div className="focus-inset" ref={panelRef} tabIndex={-1}>
      <div
        className={cn(
          "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 pt-(--settings-row-padding) @md:gap-y-5 @md:px-6",
          reviewing || extending ? "pb-3 @md:pb-4" : "pb-4 @md:pb-6"
        )}
      >
        <div
          className={cn("min-w-0 tabular-nums", {
            "col-span-full": reviewing,
            "col-span-full @md:col-span-1": !inline && !reviewing,
          })}
        >
          <SettingsRowText title={text.title}>
            {text.description}
          </SettingsRowText>
        </div>
        {action !== null && (
          <div
            className={cn({
              "col-span-full": reviewing,
              "col-span-full @md:col-span-1": !inline && !reviewing,
              "order-last @md:order-none": !inline && !reviewing,
            })}
          >
            {action}
          </div>
        )}
        {showChart && (
          <div className="col-span-full">
            <OlderMailChart
              estimated={reviewing && preview.data?.estimatedVolume === true}
              now={now}
              parts={parts}
              volume={volume}
            />
          </div>
        )}
      </div>
      <LazyMotion features={domAnimation}>
        <AnimatePresence initial={false}>
          {review !== null && (
            <MailLayoutRegion key="review">
              <ReviewForm
                data={data}
                max={max}
                onMaxChange={setMaxDraft}
                onReviewChange={onReviewChange}
                onStart={onStart}
                pendingAction={pendingAction}
                preview={preview}
                reachDate={reachDate}
                review={review}
              />
            </MailLayoutRegion>
          )}
          {extending && run !== null && (
            <MailLayoutRegion key={`limit-${run.id}-${run.max}`}>
              <ExtendForm
                data={data}
                onChange={onChange}
                pendingAction={pendingAction}
                run={run}
              />
            </MailLayoutRegion>
          )}
        </AnimatePresence>
      </LazyMotion>
    </div>
  );
};

const OlderMailUsage = ({ data }: { data: OlderMail }) => {
  let newMail = 0;
  let olderMail = 0;
  for (const { key } of OLDER_MAIL_FEATURES) {
    newMail += data.usage[key].newMail;
    olderMail += data.usage[key].olderMail;
  }
  return (
    <SettingsCard>
      <Collapsible>
        <CollapsibleTrigger variant="settings">
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block",
                settingsSurfaceVariants({ variant: "title" })
              )}
            >
              Usage this month
            </span>
            <span
              className={cn(
                "mt-0.5 block",
                settingsSurfaceVariants({ variant: "value" })
              )}
            >
              This mailbox
              {data.periodStart !== null &&
                `, since ${formatDay(data.periodStart)}`}
            </span>
          </span>
          <span className="text-body-sm text-fg tabular-nums">
            {formatMoney(newMail + olderMail)}
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="px-4 pb-4 @md:px-6 @md:pb-5">
            <table className="w-full text-caption/5 text-fg tabular-nums">
              <thead>
                <tr className="text-muted-fg">
                  <th className="py-1 text-left font-normal" scope="col">
                    Feature
                  </th>
                  <th
                    className="w-20 py-1 text-right font-normal @md:w-24"
                    scope="col"
                  >
                    New mail
                  </th>
                  <th
                    className="w-20 py-1 text-right font-normal @md:w-24"
                    scope="col"
                  >
                    Older mail
                  </th>
                </tr>
              </thead>
              <tbody>
                {OLDER_MAIL_FEATURES.map(({ key, title }) => (
                  <tr key={key}>
                    <th className="py-1 text-left font-normal" scope="row">
                      {title}
                    </th>
                    {[
                      { amount: data.usage[key].newMail, column: "new" },
                      { amount: data.usage[key].olderMail, column: "older" },
                    ].map(({ amount, column }) => (
                      <td
                        className={cn("py-1 text-right", {
                          "text-muted-fg": amount === 0,
                        })}
                        key={column}
                      >
                        {formatMoney(amount)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border">
                  <th className="pt-2 text-left font-medium" scope="row">
                    Total
                  </th>
                  <td className="pt-2 text-right font-medium">
                    {formatMoney(newMail)}
                  </td>
                  <td className="pt-2 text-right font-medium">
                    {formatMoney(olderMail)}
                  </td>
                </tr>
              </tfoot>
            </table>
            {data.coverage.search !== null && (
              <p className="mt-3 text-caption/5 text-muted-fg">
                When search starts, Quieter covers up to 200 emails from the
                previous 7 days.
              </p>
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </SettingsCard>
  );
};

const runAnnouncements = {
  done: "Older mail finished",
  failed: "Older mail paused by a problem",
  limit: "Older mail paused at its limit",
  paused: "Older mail paused",
  running: "Including older mail",
  stopped: "Older mail stopped",
} as const satisfies Record<OlderMailRun["state"], string>;

export const OlderMailSettings = (props: OlderMailSettingsProps) => {
  const { data } = props;
  return (
    <>
      <SettingsSectionLayout
        description={
          data.canManage
            ? "Choose how far back to go and the most to spend."
            : "See which older emails are included and what they cost."
        }
        title="Older mail"
      >
        <SettingsCard>
          <OlderMailPanel {...props} />
        </SettingsCard>
        <output className="sr-only">
          {data.run === null ? "" : runAnnouncements[data.run.state]}
        </output>
      </SettingsSectionLayout>
      <OlderMailUsage data={data} />
    </>
  );
};
