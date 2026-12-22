"use client";

import { ArrowRight02Icon, Github01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@quieter/ui/button";
import { useColorMode } from "@quieter/ui/color-mode";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";

import { CatalogLink } from "../catalog-link";

const stars = [
  [6, 20, 0.9],
  [17, 58, 0.6],
  [29, 12, 0.7],
  [41, 40, 1],
  [52, 18, 0.6],
  [58, 62, 0.7],
  [66, 9, 0.9],
  [79, 26, 0.6],
  [88, 12, 1],
  [94, 48, 0.7],
] as const;

export const HeroTile = () => {
  const { colorMode, setColorMode } = useColorMode();
  const nextMode = colorMode === "dark" ? "light" : "dark";

  return (
    <div data-showcase="hero" className="relative size-full">
      <div data-showcase="sky" className="absolute overflow-hidden">
        <svg
          aria-hidden
          data-showcase="stars"
          className="absolute inset-0 size-full text-fg"
        >
          {stars.map(([x, y, radius]) => (
            <circle
              cx={`${x}%`}
              cy={`${y}%`}
              fill="currentColor"
              key={x}
              opacity={radius * 0.7}
              r={radius}
            />
          ))}
        </svg>
        <button
          aria-label={`Switch to ${nextMode} mode`}
          data-showcase="sun"
          className="absolute cursor-pointer rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-fg focus-visible:ring-inset"
          onClick={() => {
            setColorMode(nextMode);
          }}
          type="button"
        />
      </div>
      <div data-showcase="horizon" className="absolute inset-x-0 h-px" />
      <svg
        aria-hidden
        data-showcase="water"
        className="absolute"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2"
        viewBox="0 0 300 100"
      >
        <path d="M62 14h52M130 14h74M222 14h26" />
        <path d="M84 30h70M172 30h46" opacity=".85" />
        <path d="M104 46h24M142 46h58" opacity=".65" />
        <path d="M122 62h44M180 62h12" opacity=".45" />
        <path d="M140 78h26" opacity=".3" />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-6 @xl:p-8">
        <h1 className="text-display-md font-medium text-balance">quieter ui</h1>
        <div className="flex flex-wrap gap-2 *:pointer-events-auto">
          <Button
            nativeButton={false}
            render={<CatalogLink href="/components" />}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders a link through its render slot.
            role="link"
          >
            All components
            <Icon aria-hidden icon={ArrowRight02Icon} />
          </Button>
          <Button
            nativeButton={false}
            // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- The shared Button gives the anchor its visible text.
            render={<a href="https://github.com/quieter-email/quieter" />}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders an anchor through its render slot.
            role="link"
            variant="outline"
          >
            <Icon aria-hidden icon={Github01Icon} />
            GitHub
          </Button>
        </div>
      </div>
      <IconButtonTooltip label="Shader lab">
        <a
          aria-label="Shader lab"
          className="absolute hidden size-8 items-center justify-center rounded-full text-fg focus-visible:outline-2 focus-visible:outline-ring dark:flex"
          data-showcase="lab-star"
          href="https://shaders.quieter.email"
        >
          <svg aria-hidden className="size-3.5" viewBox="0 0 16 16">
            <path
              d="M8 0c.6 5 2.4 7.4 8 8-5.6.6-7.4 3-8 8-.6-5-2.4-7.4-8-8 5.6-.6 7.4-3 8-8Z"
              fill="currentColor"
            />
          </svg>
        </a>
      </IconButtonTooltip>
    </div>
  );
};
