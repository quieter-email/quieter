"use client";

import { ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { Button } from "@quieter/ui/button";
import { useColorMode } from "@quieter/ui/color-mode";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";

import { CatalogLink } from "../catalog-link";

const githubMark =
  "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";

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
            <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
              <path d={githubMark} />
            </svg>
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
