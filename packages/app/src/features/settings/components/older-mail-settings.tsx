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
  formatMoney,
  formatMoneyRange,
  getDateDaysAgo,
  getOlderMailBudget,
  getVolumeIndex,
  OLDER_MAIL_DAYS,
  OLDER_MAIL_FEATURES,
  OLDER_MAIL_MAX_EMAILS,
} from "../domain/older-mail";
import type {
  OlderMail,
  OlderMailChange,
  OlderMailPreview,
  OlderMailReview,
  OlderMailRun,
} from "../domain/older-mail";
import { OlderMailChart } from "./older-mail-chart";
import type { OlderMailChartParts } from "./older-mail-chart";

const DEFAULT_REVIEW: OlderMailReview = { days: 30, features: ["search"] };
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
  hasAutomationAccess: boolean;
  now: Date;
  onChange: (change: OlderMailChange) => void;
  onReviewChange: (review: OlderMailReview | null) => void;
  onStart: (max: number) => void;
  pendingAction: OlderMailChange["action"] | "start" | null;
  preview: OlderMailPreviewState;
  /** The choices being reviewed, or null while the review is closed. */
  review: OlderMailReview | null;
};

const getBudgetNotice = (data: OlderMail) => {
  if (getOlderMailBudget(data) >= MIN_SPEND) {
    return null;
  }
  return data.teamRemaining < MIN_SPEND
    ? "Your team has reached its monthly limit for older mail."
    : "Your team has no included balance left. Older mail can’t use added credits.";
};

const MoneyField = ({
  disabled,
  label,
  max,
  onChange,
  value,
}: {
  disabled: boolean;
  label: string;
  max: number;
  onChange: (value: number | null) => void;
  value: number | null;
}) => (
  <NumberField
    className="w-35 shrink-0 @md:w-37"
    disabled={disabled}
    format={{
      currency: "USD",
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
      style: "currency",
    }}
    max={Math.max(max, MIN_SPEND)}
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

const TeamLimit = ({ data, label }: { data: OlderMail; label: string }) => (
  <DetailLine label={label}>
    {formatMoney(floorToCents(data.teamRemaining))} of{" "}
    {formatMoney(data.teamLimit)} left
  </DetailLine>
);

const FeatureChoices = ({
  hasAutomationAccess,
  onReviewChange,
  prices,
  review,
}: {
  hasAutomationAccess: boolean;
  onReviewChange: (review: OlderMailReview) => void;
  prices: OlderMailPreview["estimates"] | undefined;
  review: OlderMailReview;
}) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-3">
      {OLDER_MAIL_FEATURES.map((feature) => {
        const inputId = `${id}-${feature.key}`;
        const checked = review.features.includes(feature.key);
        const unavailable =
          "requiresAutomationAccess" in feature && !hasAutomationAccess;
        const estimate = prices?.[feature.key];
        let detail: string | undefined =
          "description" in feature ? feature.description : undefined;
        let price = <Skeleton className="my-1 h-3 w-20" />;
        if (unavailable) {
          detail = "Requires Pro access for this team.";
          price = <span />;
        } else if (estimate !== undefined) {
          price = (
            <span
              className={cn(
                "shrink-0 tabular-nums",
                checked ? "text-fg" : "text-muted-fg"
              )}
            >
              {estimate.count === 0
                ? "Nothing to add"
                : formatMoneyRange(estimate)}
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
  hasAutomationAccess,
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
  | "data"
  | "hasAutomationAccess"
  | "onReviewChange"
  | "onStart"
  | "pendingAction"
  | "preview"
> & {
  max: number | null;
  onMaxChange: (max: number | null) => void;
  reachDate: Date | null;
  review: OlderMailReview;
}) => {
  const estimate = preview.data;
  const empty = review.features.length === 0;
  const budget = getOlderMailBudget(data);
  const budgetNotice = getBudgetNotice(data);
  let maxDescription =
    "Pauses here, even if unfinished. Uses only your included balance.";
  if (budgetNotice !== null) {
    maxDescription = budgetNotice;
  } else if (max === null) {
    maxDescription = "Enter the most you want to spend.";
  } else if (!empty && estimate !== undefined && reachDate !== null) {
    const day = formatDay(reachDate);
    maxDescription =
      max < estimate.low
        ? `Estimated to reach about ${day}, then pauses for you to decide.`
        : `May pause around ${day} for you to decide. Uses only your included balance.`;
  }
  let startLabel = "Include older mail";
  if (!empty && estimate !== undefined && estimate.count > 0) {
    startLabel =
      max !== null && max < estimate.high
        ? `Start with ${formatMoney(max)} max`
        : `Include ${formatEmails(estimate.count)}`;
  }
  let cost: ReactNode = <Skeleton className="h-5 w-28" />;
  if (empty) {
    cost = formatMoney(0);
  } else if (estimate !== undefined) {
    cost = formatMoneyRange(estimate);
  }

  return (
    <div className={formClassName}>
      <FeatureChoices
        hasAutomationAccess={hasAutomationAccess}
        onReviewChange={onReviewChange}
        prices={preview.data?.estimates}
        review={review}
      />
      <Separator />
      <div className="flex flex-col gap-4">
        {preview.error === null ? (
          <div className="flex min-h-6.5 items-center justify-between gap-4">
            <span className="text-body-sm text-fg">Estimated cost</span>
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
        <div className="flex items-center justify-between gap-4">
          <SettingsRowText className="flex-1" title="Max to spend">
            {maxDescription}
          </SettingsRowText>
          <MoneyField
            disabled={budgetNotice !== null || pendingAction !== null}
            label="Max to spend"
            max={budget}
            onChange={onMaxChange}
            value={max}
          />
        </div>
        <div className="flex flex-col gap-1">
          <DetailLine label={`Paid by ${data.teamName}`}>
            {data.remaining === null
              ? "Unlimited balance"
              : `${formatMoney(floorToCents(data.remaining))} available`}
          </DetailLine>
          <TeamLimit data={data} label="Team limit for older mail this month" />
        </div>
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
            estimate.count === 0 ||
            preview.isUpdating ||
            budgetNotice !== null ||
            max === null ||
            max < MIN_SPEND ||
            pendingAction !== null
          }
          onClick={() => {
            if (max !== null) {
              onStart(max);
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
  const budget = getOlderMailBudget(data);
  const budgetNotice = getBudgetNotice(data);
  const toFinish =
    run.processed > 0
      ? ceilToCents((run.spent / run.processed) * (run.count - run.processed))
      : 0;
  const [draft, setDraft] = useState<number | null>(
    Math.max(MONEY_STEP, Math.ceil(toFinish / MONEY_STEP) * MONEY_STEP)
  );
  const amount = draft === null ? null : Math.min(draft, budget);
  const resetsOn =
    data.periodEnd === null ? "" : `, resets ${formatDay(data.periodEnd)}`;
  let description = "Choose how much more this can spend.";
  if (budgetNotice !== null) {
    description = `${budgetNotice} Stop here, then include older mail again ${data.periodEnd === null ? "later" : `after ${formatDay(data.periodEnd)}`}.`;
  } else if (toFinish > 0) {
    description = `About ${formatMoney(toFinish)} more to finish these emails, based on the cost so far.`;
  }

  return (
    <div className={formClassName}>
      <Separator />
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <SettingsRowText className="flex-1" title="Add to your max">
            {description}
          </SettingsRowText>
          {budgetNotice === null && (
            <MoneyField
              disabled={pendingAction !== null}
              label="Add to your max"
              max={budget}
              onChange={setDraft}
              value={amount}
            />
          )}
        </div>
        <TeamLimit data={data} label={`Team limit for older mail${resetsOn}`} />
      </div>
      <ActionFooter className="@max-sm:*:basis-full">
        <Button
          disabled={pendingAction !== null}
          onClick={() => {
            onChange({ action: "stop" });
          }}
          pending={pendingAction === "stop"}
          variant="secondary"
        >
          Stop here
        </Button>
        <Button
          disabled={
            budgetNotice !== null ||
            amount === null ||
            amount < MIN_SPEND ||
            pendingAction !== null
          }
          onClick={() => {
            if (amount !== null) {
              onChange({ action: "extend", additional: amount });
            }
          }}
          pending={pendingAction === "extend"}
        >
          {amount === null || budgetNotice !== null
            ? "Continue"
            : `Continue with ${formatMoney(amount)}`}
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
  const start = Math.max(0, end - run.days);
  const reach =
    run.state === "done" && run.count < OLDER_MAIL_MAX_EMAILS
      ? start
      : estimateReachIndex({
          count: run.count,
          end,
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
  const progress = `${run.processed.toLocaleString("en-US")} of ${formatEmails(run.count)}`;
  const reach =
    run.processed > 0
      ? `${progress}, back to about ${formatDay(reachDate)}`
      : progress;
  const spent = `${formatMoney(run.spent)} of your ${formatMoney(run.max)} max used.`;
  switch (run.state) {
    case "running": {
      return { description: `${spent} You can leave this page.`, title: reach };
    }
    case "paused": {
      return {
        description: `${spent} Nothing restarts by itself.`,
        title: `Paused at ${progress}`,
      };
    }
    case "limit": {
      let title = `Paused at your ${formatMoney(run.max)} max`;
      if (run.spent + MIN_SPEND < run.max) {
        if (data.teamRemaining < MIN_SPEND) {
          title = "Paused at the team limit";
        } else if (data.remaining !== null && data.remaining < MIN_SPEND) {
          title = "Paused because the balance ran out";
        }
      }
      return { description: `${reach}. Nothing restarts by itself.`, title };
    }
    case "failed": {
      return {
        description: `${spent} Resume to try again, or stop here and keep what is done.`,
        title: `A problem paused this at ${progress}`,
      };
    }
    case "stopped": {
      return {
        description: `${formatMoney(run.spent)} used. Emails already processed stay included.`,
        title: `Stopped at ${progress}`,
      };
    }
    case "done": {
      const features = listFormatter.format(
        OLDER_MAIL_FEATURES.filter(({ key }) => run.features.includes(key)).map(
          (feature) => feature.title
        )
      );
      let title = `The last ${run.days} days are included`;
      if (run.truncated || run.count >= OLDER_MAIL_MAX_EMAILS) {
        title = `Included ${formatEmails(run.count)}, newest first`;
      } else if (formatDay(run.startedAt) !== formatDay(now)) {
        title = `Mail since ${formatDay(reachDate)} is included`;
      }
      return {
        description: `${formatEmails(run.count)} for ${features}. ${formatMoney(run.spent)} used.`,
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
        "Search setup covers up to 200 emails from the previous 7 days.",
      title: "Choose how far back to go",
    };
  }
  const day = formatDay(since);
  let count = 0;
  for (const emails of data.volume.slice(
    getVolumeIndex(data.volume, now, since)
  )) {
    count += emails;
  }
  return {
    description: `${count > 0 ? `About ${formatEmails(count)}. ` : ""}Choose older emails to include.`,
    title: `Search goes back to ${day}`,
  };
};

const getReviewText = ({
  data,
  error,
}: Pick<OlderMailPreviewState, "data" | "error">) => {
  if (error !== null) {
    return "Could not count these emails.";
  }
  if (data === undefined) {
    return "Counting emails…";
  }
  if (data.truncated) {
    const total = formatEmails(OLDER_MAIL_MAX_EMAILS);
    return data.count === 0
      ? `Nothing to add among the newest ${total}.`
      : `${formatEmails(data.count)} to process from the newest ${total}.`;
  }
  if (data.count === 0) {
    return "Nothing to add in this range";
  }
  return `${formatEmails(data.count)}, newest first${data.estimatedVolume ? ". Daily amounts are estimated." : ""}`;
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
  const range = Math.max(0, volume.length - review.days);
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
            processed: preview.count * share,
            start: range,
            volume,
          })
        : range;
  }
  return { included, planned, range };
};

const OlderMailPanel = ({
  data,
  hasAutomationAccess,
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

  const max =
    maxDraft === null ? null : Math.min(maxDraft, getOlderMailBudget(data));
  const volume =
    reviewing && preview.data !== undefined ? preview.data.volume : data.volume;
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
    text = { description: getReviewText(preview), title: "How far back" };
    if (max !== null && preview.data !== undefined && max < preview.data.high) {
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
      <ToggleGroup
        aria-label="How far back"
        className="w-full @md:w-auto"
        disabled={busy}
        onValueChange={([value]) => {
          const days = OLDER_MAIL_DAYS.find(
            (option) => String(option) === value
          );
          if (days !== undefined) {
            onReviewChange({ ...review, days });
          }
        }}
        value={[String(review.days)]}
      >
        {OLDER_MAIL_DAYS.map((days) => (
          <Toggle
            className="flex-1 @md:flex-none"
            key={days}
            value={String(days)}
          >
            {days} days
          </Toggle>
        ))}
      </ToggleGroup>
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
    (run?.state === "paused" || run?.state === "failed")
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
      </ActionFooter>
    );
  } else if (data.canManage && run?.state !== "limit") {
    action = (
      <Button
        className="w-full @md:w-auto"
        onClick={() => {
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
  const extending = !reviewing && run?.state === "limit" && data.canManage;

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
            "col-span-full @md:col-span-1": !inline,
          })}
        >
          <SettingsRowText title={text.title}>
            {text.description}
          </SettingsRowText>
        </div>
        {action !== null && (
          <div
            className={cn({
              "col-span-full @md:col-span-1": !inline,
              "order-last @md:order-none": !inline && !reviewing,
            })}
          >
            {action}
          </div>
        )}
        <div className="col-span-full">
          <OlderMailChart
            estimated={reviewing && preview.data?.estimatedVolume === true}
            now={now}
            parts={parts}
            volume={volume}
          />
        </div>
      </div>
      <LazyMotion features={domAnimation}>
        <AnimatePresence initial={false}>
          {review !== null && (
            <MailLayoutRegion key="review">
              <ReviewForm
                data={data}
                hasAutomationAccess={hasAutomationAccess}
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
        description="Let these features look further back. You choose how far, and the most it can cost."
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
