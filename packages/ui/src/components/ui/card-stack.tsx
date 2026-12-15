"use client";

import {
  AnimatePresence,
  domAnimation,
  LazyMotion,
  m,
  useIsPresent,
  useReducedMotion,
} from "motion/react";
import { useId, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import { cn } from "../../lib/cn";
import { Button, buttonVariants } from "./button";
import { ChevronDownIcon } from "./icons";

const visibleCardLimit = 3;

type CardStackStyle = CSSProperties & {
  "--card-stack-count"?: number;
  "--card-stack-index"?: number;
};

export type CardStackItem = {
  id: string;
  content: ReactNode;
};

export type CardStackProps = {
  items: CardStackItem[];
  totalCount: number;
  footer?: ReactNode;
  label: string;
  onPinnedChange: (pinned: boolean) => void;
  pinned: boolean;
};

const CardStackCard = ({
  children,
  index,
  tucked,
}: {
  children: ReactNode;
  index: number;
  tucked: boolean;
}) => {
  const isPresent = useIsPresent();
  const reducedMotion = useReducedMotion() === true;
  const style: CardStackStyle = { "--card-stack-index": index };

  return (
    <m.div
      animate={{ opacity: 1 }}
      className="card-stack-card"
      exit={{ opacity: 0 }}
      inert={tucked || !isPresent}
      initial={{ opacity: 0 }}
      style={style}
      transition={{ duration: reducedMotion ? 0 : 0.15 }}
    >
      <div className="card-stack-content">{children}</div>
    </m.div>
  );
};

export const CardStack = ({
  items,
  totalCount,
  footer,
  label,
  onPinnedChange,
  pinned,
}: CardStackProps) => {
  const cardsId = useId();
  const reducedMotion = useReducedMotion() === true;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [hover, setHover] = useState<"inactive" | "preview" | "dismissed">(
    "inactive"
  );
  const expanded = pinned || hover === "preview";
  const cards = items.slice(0, visibleCardLimit);
  const hiddenCount = totalCount - 1;
  const style: CardStackStyle = { "--card-stack-count": cards.length };

  if (cards.length === 0) {
    return null;
  }

  const count = (
    <>
      +{hiddenCount}
      <ChevronDownIcon className="card-stack-indicator" />
    </>
  );

  return (
    // The group only tracks hover, focus and Escape around its own controls.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Every action also has its own control inside.
    <div
      aria-label={label}
      className="card-stack"
      data-expanded={expanded ? "" : undefined}
      onFocusCapture={(event) => {
        if (
          hover === "preview" &&
          triggerRef.current?.contains(event.target) !== true
        ) {
          onPinnedChange(true);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded && !event.defaultPrevented) {
          event.preventDefault();
          setHover("dismissed");
          onPinnedChange(false);
          triggerRef.current?.focus({ preventScroll: true });
        }
      }}
      onPointerDownCapture={(event) => {
        if (
          hover === "preview" &&
          event.target instanceof Node &&
          triggerRef.current?.contains(event.target) !== true
        ) {
          onPinnedChange(true);
        }
      }}
      onPointerEnter={(event) => {
        if (
          event.pointerType === "mouse" &&
          window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
          totalCount > 1 &&
          !pinned &&
          hover !== "dismissed"
        ) {
          setHover("preview");
        }
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") {
          setHover("inactive");
        }
      }}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- A fieldset would add form semantics to a list of reminders.
      role="group"
      style={style}
    >
      {hiddenCount > 0 ? (
        <Button
          aria-controls={cardsId}
          aria-expanded={expanded}
          aria-label={`${hiddenCount} more ${label.toLowerCase()}`}
          aria-pressed={pinned}
          className="card-stack-trigger"
          onClick={() => {
            // A click keeps a hover preview open. Only a pinned stack closes.
            setHover(pinned ? "dismissed" : "inactive");
            onPinnedChange(!pinned);
          }}
          ref={triggerRef}
          size="xs"
          variant="option"
        >
          {count}
        </Button>
      ) : null}
      <LazyMotion features={domAnimation}>
        <div className="card-stack-cards" id={cardsId}>
          <AnimatePresence initial={false}>
            {cards.map((item, index) => (
              <CardStackCard
                index={index}
                key={item.id}
                tucked={!expanded && index > 0}
              >
                {item.content}
                {hiddenCount > 0 ? (
                  <span
                    aria-hidden
                    className={cn(buttonVariants({ size: "xs" }), "invisible")}
                  >
                    {count}
                  </span>
                ) : null}
              </CardStackCard>
            ))}
          </AnimatePresence>
        </div>
        <AnimatePresence initial={false}>
          {totalCount > visibleCardLimit && footer !== undefined ? (
            <m.div
              animate={{ height: "auto" }}
              className="overflow-clip"
              exit={{ height: 0 }}
              inert={!expanded}
              initial={{ height: 0 }}
              key="footer"
              transition={{
                duration: reducedMotion ? 0 : 0.25,
                ease: [0.23, 1, 0.32, 1],
              }}
            >
              <div className="card-stack-footer">
                <div className="min-h-0 overflow-clip">
                  <div className="flex justify-center pt-1">{footer}</div>
                </div>
              </div>
            </m.div>
          ) : null}
        </AnimatePresence>
      </LazyMotion>
    </div>
  );
};
