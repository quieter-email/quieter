"use client";

import { Attachment01Icon, Message01Icon } from "@hugeicons/core-free-icons";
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
      accent: {
        yellow:
          "after:pointer-events-none after:absolute after:inset-y-0 after:left-2 after:z-0 after:w-1/3 after:rounded-l-lg after:bg-linear-to-r after:from-q-yellow/8 after:via-q-yellow/4 after:to-transparent after:content-['']",
      },
      layout: {
        adaptive: "@3xl:h-11",
        stacked: "",
      },
      lines: {
        three: "h-21",
        two: "",
      },
    },
  }
);

// Centers the avatar or checkbox so its gap to the row highlight (inset-x-2)
// matches the gap above and below it: 60px stacked rows, 44px adaptive rows.
// Sits above the row trigger, which spans the whole frame.
export const mailListRowSelectionCellVariants = cva(
  "relative z-20 ms-4.75 flex h-full shrink-0 items-center justify-center",
  {
    defaultVariants: { layout: "stacked" },
    variants: {
      layout: { adaptive: "@3xl:ms-2.75", stacked: "" },
    },
  }
);

const rowOverlayClassName =
  "pointer-events-none absolute inset-x-2 z-0 rounded-lg bg-selection/45 dark:bg-selection";

// Match the highlight while keeping the whole frame clickable.
const rowTriggerClassName =
  "absolute inset-0 z-10 rounded-xl text-left outline-none before:pointer-events-none before:absolute before:inset-x-2 before:rounded-lg focus-visible:before:outline-1 focus-visible:before:-outline-offset-1 focus-visible:before:outline-ring";

export const mailListRowParts = {
  listOverlay: `${rowOverlayClassName} inset-y-0`,
  listTrigger: `${rowTriggerClassName} before:inset-y-0`,
  overlay: `${rowOverlayClassName} inset-y-1`,
  selectionButton:
    "relative size-9.5 rounded-lg border border-transparent focus-visible:z-20 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden disabled:pointer-events-none",
  // Revealed behind a row frame that slides left by --row-swipe-offset. The
  // action's leading edge follows the frame so its label tracks the swipe.
  swipeAction:
    "absolute inset-0 z-0 flex translate-x-[calc(100%+var(--row-swipe-offset,0px))] items-stretch bg-success text-caption/4 font-semibold text-success-fg outline-none transition-transform duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) group-data-[swipe=dragging]/swipe:transition-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 motion-reduce:transition-none",
  swipeActionLabel:
    "flex w-26 shrink-0 flex-col items-center justify-center gap-1 transition-transform duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) group-data-swipe-armed/swipe:scale-110 motion-reduce:transition-none motion-reduce:group-data-swipe-armed/swipe:scale-100 [&_svg]:size-5",
  swipeFrame:
    "z-10 translate-x-[var(--row-swipe-offset,0px)] transition-transform duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) group-data-[swipe=dragging]/swipe:transition-none motion-reduce:transition-none",
  swipeViewport:
    "group/swipe relative isolate touch-pan-y touch-pinch-zoom overflow-clip rounded-xl",
  trigger: `${rowTriggerClassName} before:inset-y-1`,
  unreadIndicator:
    "pointer-events-none absolute top-1/2 left-0 z-20 h-6 w-1 -translate-y-1/2 rounded-r-full bg-primary",
  viewport:
    "min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))] contain-strict",
} as const;

export const MailListRowSelectionMark = ({
  selected,
}: {
  selected: boolean;
}) => (
  <span
    className={cn(
      "flex size-4.5 items-center justify-center rounded-xs border bg-section text-transparent shadow-xs transition-[background-color,border-color,color] duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out)",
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

type MailListRowDetailsProps = Pick<
  VariantProps<typeof mailListRowFrameVariants>,
  "layout"
> & {
  actions?: ReactNode;
  active?: boolean;
  badge?: ReactNode;
  /** A compact third line; pair it with a `lines: "three"` stacked frame. */
  footer?: ReactNode;
  inset?: "default" | "balanced";
  metadata?: ReactNode;
  sender: string;
  senderEmail?: string;
  senderPrefix?: ReactNode;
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
  inset = "default",
  layout = "stacked",
  metadata,
  sender,
  senderEmail,
  senderPrefix,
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
        "ps-3 pe-5 @sm:ps-4 @sm:pe-6": inset === "default",
        "py-2 ps-2 pe-4": inset === "balanced",
      }
    )}
  >
    <div
      className={cn(
        "flex min-w-0 flex-1 flex-col justify-center gap-0.5 overflow-x-clip",
        {
          "@3xl:grid @3xl:grid-cols-[clamp(calc(var(--spacing)*40),25%,calc(var(--spacing)*72))_minmax(calc(var(--spacing)*24),1fr)_minmax(0,max-content)_minmax(0,max-content)_calc(var(--spacing)*16)] @3xl:items-center @3xl:gap-3":
            layout === "adaptive",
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
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {badge !== undefined && badge !== null && (
              <span className="inline-flex shrink-0 items-center justify-center">
                {badge}
              </span>
            )}
            <p className="min-w-0 truncate text-left text-body-sm/4.5 text-fg">
              {senderPrefix !== undefined && senderPrefix !== null && (
                <span className="font-medium text-muted-fg">
                  {senderPrefix}
                </span>
              )}
              <span
                className={cn({
                  "font-medium": !unread,
                  "font-semibold": unread,
                })}
              >
                {sender}
              </span>
              {senderEmail && (
                <span className="ml-2 hidden text-micro text-muted-fg @xl:inline">
                  {senderEmail}
                </span>
              )}
            </p>
          </div>
        </div>

        <div
          className={cn("flex shrink-0 items-center gap-2", {
            "@3xl:contents": layout === "adaptive",
          })}
        >
          <div
            className={cn("contents min-w-0 items-center gap-2", {
              "@3xl:col-start-3 @3xl:row-start-1 @3xl:flex":
                layout === "adaptive",
            })}
          >
            {metadata}
          </div>
          <div
            className={cn(
              "grid shrink-0 grid-cols-1 items-center justify-items-end",
              {
                "@3xl:col-start-5 @3xl:row-start-1": layout === "adaptive",
              }
            )}
          >
            <span
              className={cn(
                "col-start-1 row-start-1 text-caption tabular-nums",
                {
                  "font-semibold text-fg/90": unread,
                  "group-hover/row:opacity-0 group-has-focus-visible/row:opacity-0":
                    actions !== undefined &&
                    actions !== null &&
                    touchActions === undefined,
                  "not-pointer-coarse:group-has-focus-visible/row:opacity-0 motion-reduce:duration-0! pointer-fine:group-hover/row:opacity-0":
                    actions !== undefined &&
                    actions !== null &&
                    touchActions !== undefined,
                  "text-fg/75": active && !unread,
                  "text-muted-fg": !unread,
                  "transition-opacity duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out)":
                    touchActions === undefined,
                }
              )}
              suppressHydrationWarning
            >
              {timestamp}
            </span>
            {actions !== undefined &&
              actions !== null &&
              (touchActions === undefined ? (
                <div className="pointer-events-none col-start-1 row-start-1 flex items-center gap-1 justify-self-stretch opacity-0 transition-opacity duration-(--app-motion-duration-feedback) ease-(--app-motion-ease-out) *:flex-1 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-focus-visible/row:pointer-events-auto group-has-focus-visible/row:opacity-100">
                  {actions}
                </div>
              ) : (
                // Grow only the space for the action. Its whole button stays anchored at the row end.
                <div className="pointer-events-none col-start-1 row-start-1 grid grid-cols-[0fr] justify-end justify-self-end opacity-0 transition-[grid-template-columns] duration-100 ease-(--app-motion-ease-out) group-has-focus-visible/row:pointer-events-auto group-has-focus-visible/row:grid-cols-[1fr] group-has-focus-visible/row:opacity-100 motion-reduce:duration-0! pointer-coarse:hidden pointer-fine:group-hover/row:pointer-events-auto pointer-fine:group-hover/row:grid-cols-[1fr] pointer-fine:group-hover/row:opacity-100">
                  <div className="flex min-w-0 items-center justify-end *:shrink-0">
                    {actions}
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>

      <div
        className={cn("flex w-full min-w-0 items-center gap-1.5", {
          "@3xl:contents": layout === "adaptive",
        })}
      >
        <p
          className={cn(
            "min-w-0 flex-1 truncate text-left text-body-sm/4.5 @sm:min-w-24",
            {
              "@3xl:col-start-2 @3xl:row-start-1": layout === "adaptive",
              "font-medium text-fg": unread,
              "text-muted-fg": !unread,
            }
          )}
        >
          {subject}
        </p>
        <div
          className={cn("contents min-w-0 items-center gap-1.5", {
            "@3xl:col-start-4 @3xl:row-start-1 @3xl:flex @3xl:flex-wrap @3xl:gap-y-1":
              layout === "adaptive",
          })}
        >
          {subjectTrailing}
        </div>
        {touchActions !== undefined && touchActions !== null && (
          <div
            className={cn(
              "pointer-events-auto -my-2.75 -me-2 hidden shrink-0 items-center pointer-coarse:flex",
              {
                "@3xl:col-start-6 @3xl:row-start-1": layout === "adaptive",
              }
            )}
          >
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
