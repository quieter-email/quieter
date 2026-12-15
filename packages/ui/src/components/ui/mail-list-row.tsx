"use client";

import {
  Attachment01Icon,
  Message01Icon,
  StarIcon,
} from "@hugeicons/core-free-icons";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";

import { cn } from "../../lib/cn";
import { Icon } from "./icon";

export const mailListRowFrameVariants = cva(
  "group/row relative flex h-15 items-stretch rounded-xl",
  {
    defaultVariants: {
      layout: "stacked",
      lines: "two",
    },
    variants: {
      layout: {
        adaptive: "@3xl:h-12.75",
        stacked: "",
      },
      lines: {
        result: "lg:h-22 lg:[--avatar-cell-height:--spacing(14)]",
        resultWithFile: "lg:h-32 lg:[--avatar-cell-height:--spacing(14)]",
        three: "h-21",
        two: "",
      },
    },
  }
);

export const mailListRowSelectionCellVariants = cva(
  "relative z-20 ms-4.75 flex h-[var(--avatar-cell-height,100%)] shrink-0 items-center justify-center lg:ms-6.75",
  {
    defaultVariants: { layout: "stacked" },
    variants: {
      layout: { adaptive: "lg:@3xl:ms-9.5", stacked: "" },
    },
  }
);

const rowOverlayClassName =
  "pointer-events-none absolute inset-x-2 z-0 rounded-lg bg-selection/45 dark:bg-selection";

// Match the highlight while keeping the whole frame clickable.
const rowTriggerClassName =
  "absolute inset-0 z-10 rounded-xl text-left outline-none before:pointer-events-none before:absolute before:inset-x-2 before:rounded-lg focus-row";

export const mailListRowParts = {
  defaultInset: "ps-3 pe-5 @sm:ps-4 @sm:pe-6",
  listOverlay: `${rowOverlayClassName} inset-y-0 lg:rounded-sm lg:bg-primary/10 lg:shadow-surface lg:dark:bg-selection @3xl:inset-x-3`,
  listTrigger: `${rowTriggerClassName} before:inset-y-0`,
  overlay: `${rowOverlayClassName} inset-y-1`,
  selectedOverlay:
    "pointer-events-none absolute inset-x-2 inset-y-0 z-0 rounded-sm bg-primary/10 dark:bg-q-purple/15 @3xl:inset-x-3 @3xl:[li[data-selected]+li:not([data-day-heading])_&]:-top-0.5 @3xl:[li[data-selected]+li:not([data-day-heading])_&]:rounded-t-none @3xl:[li:has(+li[data-selected]:not([data-day-heading]))_&]:rounded-b-none",
  selectionButton:
    "relative size-9.5 rounded-lg border border-transparent focus-visible:z-20 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden disabled:pointer-events-none",
  // Revealed behind a row frame that slides left by --row-swipe-offset. The
  // action's leading edge follows the frame so its label tracks the swipe.
  swipeAction:
    "absolute inset-0 z-0 flex translate-x-[calc(100%+var(--row-swipe-offset,0px))] items-stretch bg-success text-caption/4 font-semibold text-success-fg outline-none transition-transform duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) group-data-[swipe=dragging]/swipe:transition-none focus-visible:ring-1 focus-visible:ring-ring focus-inset focus-visible:ring-inset disabled:opacity-50 motion-reduce:transition-none",
  swipeActionLabel:
    "flex w-26 shrink-0 flex-col items-center justify-center gap-1 transition-transform duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) group-data-swipe-armed/swipe:scale-110 motion-reduce:transition-none motion-reduce:group-data-swipe-armed/swipe:scale-100 [&_svg]:size-5",
  swipeFrame:
    "z-10 translate-x-[var(--row-swipe-offset,0px)] transition-transform duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) group-data-[swipe=dragging]/swipe:transition-none motion-reduce:transition-none",
  swipeViewport:
    "group/swipe relative isolate touch-pan-y touch-pinch-zoom overflow-clip rounded-xl",
  trigger: `${rowTriggerClassName} before:inset-y-1`,
  unreadIndicator:
    "pointer-events-none absolute top-[calc(var(--avatar-cell-height,100%)/2)] left-0 z-20 h-6 w-1 -translate-y-1/2 rounded-r-full bg-primary lg:left-4 lg:size-1.5 lg:rounded-full lg:@3xl:left-7",
  viewport:
    "min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))] contain-strict outline-none focus-inset",
} as const;

export const MailListRowSelectionMark = ({
  selected,
}: {
  selected: boolean;
}) => (
  <span
    className={cn(
      "flex size-4 items-center justify-center rounded-xs border bg-section text-transparent shadow-xs transition-[background-color,border-color,color] duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out)",
      {
        "border-border": !selected,
        "border-primary bg-primary text-primary-fg": selected,
      }
    )}
  >
    <svg
      className="size-3.5"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 14 14"
    >
      <path d="M3 7.5 5.75 10 11 4.75" />
    </svg>
  </span>
);

export const MailListRowMetadata = ({
  attachmentCount,
  messageCount,
  title,
}: {
  attachmentCount: number;
  messageCount: number;
  title?: string;
}) => {
  if (attachmentCount === 0 && messageCount <= 1) {
    return null;
  }

  return (
    <span
      className="inline-flex shrink-0 items-center gap-2.5 text-caption text-muted-fg tabular-nums"
      title={title}
    >
      {attachmentCount > 0 && (
        <span className="inline-flex items-center gap-1">
          <Icon aria-hidden icon={Attachment01Icon} size={12} />
          <span>{attachmentCount}</span>
        </span>
      )}
      {messageCount > 1 && (
        <span className="inline-flex items-center gap-1">
          <Icon aria-hidden icon={Message01Icon} size={12} />
          <span>{messageCount}</span>
        </span>
      )}
    </span>
  );
};

const importanceStar = (
  <Icon
    aria-hidden
    fill="currentColor"
    icon={StarIcon}
    size={12}
    tone="muted"
  />
);

type MailListRowDetailsProps = Pick<
  VariantProps<typeof mailListRowFrameVariants>,
  "layout"
> & {
  actions?: ReactNode;
  active?: boolean;
  badge?: ReactNode;
  /** A compact third line; pair it with a `lines: "three"` stacked frame. */
  footer?: ReactNode;
  important?: boolean;
  inset?: "default" | "balanced" | "list";
  labels?: ReactNode;
  messageCount?: number;
  metadata?: ReactNode;
  preview?: ReactNode;
  sender: string;
  senderEmail?: string;
  senderPrefix?: ReactNode;
  senderSuffix?: string;
  subject: ReactNode;
  subjectTrailing?: ReactNode;
  timestamp: ReactNode;
  /**
   * Always-visible actions for touch screens, which cannot reveal `actions` on
   * hover. Pass `null` when touch reaches the action another way, such as
   * `trailing` or a swipe.
   */
  touchActions?: ReactNode;
  /** A control beside both lines at the row's end, e.g. a `row-tile` Button. */
  trailing?: ReactNode;
  unread?: boolean;
};

export const MailListRowDetails = ({
  actions,
  active = false,
  badge,
  footer,
  important = false,
  inset = "default",
  labels,
  layout = "stacked",
  messageCount,
  metadata,
  preview,
  sender,
  senderEmail,
  senderPrefix,
  senderSuffix,
  subject,
  subjectTrailing,
  timestamp,
  touchActions,
  trailing,
  unread = false,
}: MailListRowDetailsProps) => (
  <div
    className={cn(
      "pointer-events-none relative z-10 flex h-full min-w-0 flex-1 items-center gap-2 @sm:gap-3",
      {
        [mailListRowParts.defaultInset]: inset === "default",
        "py-2 ps-2 pe-4": inset === "balanced",
        "py-2 ps-2 pe-4 lg:ps-1 lg:pe-5 lg:@3xl:ps-2 lg:@3xl:pe-6":
          inset === "list",
      }
    )}
  >
    <div
      className={cn(
        "flex min-w-0 flex-1 flex-col justify-center gap-0.5 overflow-x-clip",
        {
          "@3xl:grid @3xl:grid-cols-[clamp(calc(var(--spacing)*32),17%,calc(var(--spacing)*46))_minmax(0,1fr)_minmax(0,14%)_fit-content(30%)_calc(var(--spacing)*14)] @3xl:items-center @3xl:gap-3":
            layout === "adaptive",
          "lg:gap-1": inset === "list",
        }
      )}
    >
      <div
        className={cn(
          "flex w-full min-w-0 items-center justify-between gap-2",
          { "@3xl:contents": layout === "adaptive" }
        )}
      >
        <div
          className={cn("flex min-w-0 flex-1 items-center gap-1.5", {
            "@3xl:contents": layout === "adaptive",
          })}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {badge !== undefined && badge !== null && (
              <span className="inline-flex shrink-0 items-center justify-center">
                {badge}
              </span>
            )}
            <p
              className="min-w-0 truncate text-left text-body-sm/4.5 text-fg"
              title={senderEmail}
            >
              {senderPrefix !== undefined && senderPrefix !== null && (
                <span className="font-medium text-muted-fg">
                  {senderPrefix}
                </span>
              )}
              <span
                className={cn({
                  "font-medium": unread || active,
                })}
              >
                {sender}
              </span>
              {senderEmail && inset !== "list" && (
                <span className="ml-2 hidden text-micro text-muted-fg @xl:inline">
                  {senderEmail}
                </span>
              )}
            </p>
            {senderSuffix && (
              <span className="max-w-2/5 min-w-0 shrink-0 truncate text-caption text-muted-fg">
                {senderSuffix}
              </span>
            )}
            {messageCount !== undefined && messageCount > 1 && (
              <span className="shrink-0 text-micro text-muted-fg tabular-nums">
                {messageCount}
              </span>
            )}
          </div>
        </div>

        <div
          className={cn("flex min-w-0 items-center gap-2", {
            "@3xl:contents": layout === "adaptive",
            "max-w-3/5": inset === "list",
          })}
        >
          {labels !== undefined && labels !== null && (
            <div
              className={cn("min-w-0 empty:hidden", {
                "@3xl:col-start-4 @3xl:row-start-1": layout === "adaptive",
              })}
            >
              {labels}
            </div>
          )}
          <div
            className={cn("contents min-w-0 items-center gap-2", {
              "@3xl:col-start-3 @3xl:row-start-1 @3xl:flex":
                layout === "adaptive",
            })}
          >
            {metadata}
          </div>
          {/* Keep the timestamp at the end and animate only the action's extra width. */}
          <div
            className={cn(
              "grid shrink-0 grid-cols-1 items-center justify-end justify-items-end",
              {
                "@3xl:col-start-5 @3xl:row-start-1": layout === "adaptive",
                "grid-cols-[0fr_max-content] transition-[grid-template-columns] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) group-has-focus-visible/row:grid-cols-[1fr_max-content] group-has-focus-visible/row:duration-(--app-motion-duration-feedback) motion-reduce:duration-0! pointer-fine:group-hover/row:grid-cols-[1fr_max-content] pointer-fine:group-hover/row:duration-(--app-motion-duration-feedback)":
                  actions !== undefined &&
                  actions !== null &&
                  touchActions !== undefined,
              }
            )}
          >
            <span
              className={cn(
                "-col-end-1 row-start-1 text-caption text-muted-fg tabular-nums",
                {
                  "@3xl:text-fg": unread && layout === "adaptive",
                  "group-hover/row:opacity-0 group-has-focus-visible/row:opacity-0":
                    actions !== undefined &&
                    actions !== null &&
                    touchActions === undefined,
                  "lg:text-micro @3xl:text-caption": inset === "list",
                  "not-pointer-coarse:group-has-focus-visible/row:opacity-0 motion-reduce:duration-0! pointer-fine:group-hover/row:opacity-0":
                    actions !== undefined &&
                    actions !== null &&
                    touchActions !== undefined,
                  "transition-opacity duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out)":
                    touchActions === undefined,
                }
              )}
              suppressHydrationWarning
            >
              {important && layout === "adaptive" && (
                <span className="me-2 hidden align-middle @3xl:inline-flex">
                  {importanceStar}
                </span>
              )}
              {timestamp}
            </span>
            {actions !== undefined &&
              actions !== null &&
              (touchActions === undefined ? (
                <div className="pointer-events-none col-start-1 row-start-1 flex items-center gap-1 justify-self-stretch opacity-0 transition-opacity duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) *:flex-1 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-focus-visible/row:pointer-events-auto group-has-focus-visible/row:opacity-100">
                  {actions}
                </div>
              ) : (
                <div className="pointer-events-none col-span-2 col-start-1 row-start-1 flex min-w-0 items-center justify-end opacity-0 *:shrink-0 group-has-focus-visible/row:pointer-events-auto group-has-focus-visible/row:opacity-100 group-has-focus-visible/row:backdrop-blur-sm motion-reduce:duration-0! pointer-coarse:hidden pointer-fine:group-hover/row:pointer-events-auto pointer-fine:group-hover/row:opacity-100 pointer-fine:group-hover/row:backdrop-blur-sm">
                  {actions}
                </div>
              ))}
          </div>
        </div>
      </div>

      <div
        className={cn("flex w-full min-w-0 items-center gap-1.5", {
          "@3xl:col-start-2 @3xl:row-start-1": layout === "adaptive",
        })}
      >
        <p
          className={cn(
            "min-w-0 flex-1 truncate text-left text-body-sm/4.5 @sm:min-w-24",
            {
              "@3xl:text-body-sm/4.5 @3xl:text-fg": layout === "adaptive",
              "lg:text-caption/4.5": inset === "list",
              "text-fg": unread || active,
              "text-muted-fg": !unread && !active,
            }
          )}
        >
          {subject}
          {layout === "adaptive" &&
            preview !== null &&
            preview !== undefined && (
              <span className="ms-3 hidden text-muted-fg/85 @3xl:inline">
                {preview}
              </span>
            )}
        </p>
        <div
          className={cn("contents min-w-0 items-center gap-1.5", {
            "@3xl:flex": layout === "adaptive",
          })}
        >
          {subjectTrailing}
          {important && (
            <span
              className={cn("inline-flex shrink-0", {
                "@3xl:hidden": layout === "adaptive",
              })}
            >
              {importanceStar}
            </span>
          )}
        </div>
        {touchActions !== undefined && touchActions !== null && (
          <div className="pointer-events-auto -my-2.75 -me-2 hidden shrink-0 items-center pointer-coarse:flex">
            {touchActions}
          </div>
        )}
      </div>
      {footer !== undefined && footer !== null && (
        <div className="flex w-full min-w-0 items-center gap-1 text-body-sm/4.5 text-muted-fg">
          {footer}
        </div>
      )}
    </div>
    {trailing !== undefined && trailing !== null && (
      <div className="pointer-events-auto -me-2 flex shrink-0 items-center @sm:-ms-1">
        {trailing}
      </div>
    )}
  </div>
);
