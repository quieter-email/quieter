"use client";

import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { AnimatePresence } from "motion/react";
import { useId, useState } from "react";
import type { ReactElement, ReactNode } from "react";

export type AutomationFilters = {
  query: string;
  status: "all" | "enabled" | "paused";
};

const PREVIEW_COUNT = 6;

export const AutomationGroup = <T,>({
  action,
  children,
  description,
  empty,
  filters,
  getSearchText,
  isEnabled,
  items,
  noun,
  title,
}: {
  action?: ReactNode;
  children: (item: T, index: number) => ReactElement | null;
  description: string;
  empty: ReactNode;
  filters: AutomationFilters;
  getSearchText: (item: T) => string;
  isEnabled: (item: T) => boolean;
  items: readonly T[];
  noun: string;
  title: string;
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [collapsedResults, setCollapsedResults] =
    useState<AutomationFilters | null>(null);
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const query = filters.query.trim().toLowerCase();
  const filtering = query !== "" || filters.status !== "all";
  const isOpen = filtering ? collapsedResults !== filters : !collapsed;
  const matches = items.flatMap((item, index) => {
    if (
      (filters.status !== "all" &&
        isEnabled(item) !== (filters.status === "enabled")) ||
      (query && !getSearchText(item).toLowerCase().includes(query))
    ) {
      return [];
    }
    return [{ index, item }];
  });
  const preview = !filtering && matches.length > PREVIEW_COUNT;
  const visible = preview ? matches.slice(0, PREVIEW_COUNT) : matches;

  return (
    <section aria-label={title} className="@container">
      <div className="flex items-start justify-between gap-2 @2xl:items-center">
        <div className="min-w-0">
          <h2 className="-ml-2.5">
            <Button
              aria-label={title}
              aria-controls={id}
              aria-expanded={isOpen}
              onClick={() => {
                if (filtering) {
                  setCollapsedResults(isOpen ? filters : null);
                } else {
                  setCollapsed(!collapsed);
                }
              }}
              size="sm"
              variant="ghost"
            >
              <Icon
                aria-hidden
                className={cn({ "-rotate-90": !isOpen })}
                icon={ArrowDown01Icon}
              />
              <Text as="span" weight="medium">
                {title}
              </Text>
              <Text aria-live="polite" as="span" size="sm" tone="muted">
                {filtering
                  ? `${matches.length} of ${items.length}`
                  : items.length}
              </Text>
            </Button>
          </h2>
          <Text size="sm" tone="muted">
            {description}
          </Text>
        </div>
        {action}
      </div>
      <div id={id}>
        <AnimatePresence initial={false}>
          {isOpen && (
            <MailLayoutRegion key="list">
              <div className="pt-2">
                {matches.length === 0 &&
                  (filtering && items.length > 0 ? (
                    <Text className="my-2" size="sm" tone="muted">
                      No matching {noun}.
                    </Text>
                  ) : (
                    empty
                  ))}
                {visible.map(({ item, index }) => children(item, index))}
                <AnimatePresence initial={false}>
                  {preview && expanded && (
                    <MailLayoutRegion key="remaining">
                      {matches
                        .slice(PREVIEW_COUNT)
                        .map(({ item, index }) => children(item, index))}
                    </MailLayoutRegion>
                  )}
                </AnimatePresence>
                {preview && (
                  <Button
                    aria-expanded={expanded}
                    className="mt-1"
                    onClick={() => {
                      setExpanded(!expanded);
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    <Icon
                      aria-hidden
                      className={cn({ "rotate-180": expanded })}
                      icon={ArrowDown01Icon}
                    />
                    {expanded
                      ? `Show fewer ${noun}`
                      : `Show all ${items.length} ${noun}`}
                  </Button>
                )}
              </div>
            </MailLayoutRegion>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
};

export const AutomationRow = ({
  condition,
  controls,
  effect,
  alignEffect = "start",
  leading,
  name,
  onEdit,
}: {
  condition: string;
  controls: ReactNode;
  effect: ReactNode;
  alignEffect?: "start" | "end";
  leading: ReactNode;
  name: string;
  onEdit?: () => void;
}) => (
  <div className="flex min-h-10 items-center gap-2.5 py-1">
    <div className="flex w-6 shrink-0 justify-center">{leading}</div>
    <div className="grid min-w-0 flex-1 items-center gap-x-2.5 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.25fr)]">
      {onEdit ? (
        <div className="-ml-2.5 min-w-0">
          <Button
            aria-label={`Edit ${name}`}
            className="max-w-full"
            onClick={onEdit}
            size="sm"
            title={name}
            variant="ghost"
          >
            <Text as="span" size="sm" truncate weight="medium">
              {name}
            </Text>
          </Button>
        </div>
      ) : (
        <Text size="sm" title={name} truncate weight="medium">
          {name}
        </Text>
      )}
      <Text size="sm" title={condition} tone="muted" truncate>
        {condition}
      </Text>
      <div
        className={cn("min-w-0 text-body-sm text-muted-fg", {
          "@2xl:text-right": alignEffect === "end",
        })}
      >
        {effect}
      </div>
    </div>
    <div className="flex shrink-0 items-center gap-2.5">{controls}</div>
  </div>
);
