import { useEffect, useState } from "react";
import type { PointerEvent } from "react";

import "./inbox-zero-art.css";

// The center sheet has to paint last, even though it lifts third.
const sheets = [
  { center: 46, order: 0, transform: "translate(55 37) rotate(-12 0 42)" },
  { center: 69, order: 1, transform: "translate(73 28) rotate(-5 0 42)" },
  { center: 130, order: 4, transform: "translate(121 37) rotate(12 0 42)" },
  { center: 107, order: 3, transform: "translate(103 28) rotate(5 0 42)" },
  { center: 88, order: 2, transform: "translate(88 40)" },
];

const followPointer = (event: PointerEvent<SVGSVGElement>) => {
  const box = event.currentTarget;
  const bounds = box.getBoundingClientRect();
  const x =
    ((event.clientX - bounds.left) / bounds.width) * box.viewBox.baseVal.width;
  for (const sheet of box.querySelectorAll<SVGGElement>("[data-sheet]")) {
    const distance = (x - Number(sheet.dataset.sheet)) / 20;
    const lift = 16 * Math.exp(-0.75 * distance ** 2);
    sheet.style.setProperty("--lift", `-${lift}px`);
  }
};

const settleSheets = (event: PointerEvent<SVGSVGElement>) => {
  for (const sheet of event.currentTarget.querySelectorAll<SVGGElement>(
    "[data-sheet]"
  )) {
    sheet.style.removeProperty("--lift");
  }
};

const scenes = [
  {
    art: (
      <>
        <path data-tone="ink" d="M32 65l7-21q1-3 5-3h88q4 0 5 3l7 21Z" />
        {sheets.map(({ center, order, transform }) => (
          <g
            data-sheet={center}
            key={center}
            // oxlint-disable-next-line shadcn/no-inline-styles -- Stagger follows the horizontal position, independent of paint order.
            style={{ animationDelay: `${order * 65}ms` }}
          >
            <g transform={transform}>
              <path
                data-tone={order === 0 || order === 4 ? "shade" : undefined}
                d="M-19 62V4Q-19 0-15 0H9L19 10V62Z"
              />
              <path data-tone="tint" d="M9 0v7q0 3 3 3h7" />
              <path d="M-11 11H2m-13 6h21" opacity=".48" />
            </g>
          </g>
        ))}
        <path
          data-tone="tint"
          d="M31 68Q30 62 37 62H62C70 62 66 71 75 71H101C110 71 106 62 114 62H139Q146 62 145 68L140 104Q139 111 132 111H44Q37 111 36 104Z"
        />
        <rect
          x="73"
          y="86"
          width="30"
          height="6"
          rx="3"
          fill="currentColor"
          stroke="none"
        />
      </>
    ),
    name: "box",
  },
  {
    art: (
      <g data-crane="">
        <path data-tone="tint" d="M68 81 114 23 103 85 86 103Z" />
        <path data-tone="shade" d="M86 88 149 46 112 90 86 103Z" />
        <path data-tone="tint" d="M149 46 86 103 112 90Z" />
        <path data-tone="shade" d="M66 84 43 46 71 67 86 103Z" />
        <path data-tone="ink" d="M43 46 27 67 49 56Z" />
        <path data-tone="tint" d="M66 84 86 103 108 80 89 71Z" />
        <path data-tone="shade" d="M66 84 86 103 89 71Z" />
        <g data-wing="">
          <path d="M66 84 64 19 108 80Z" />
          <path data-tone="shade" d="M64 19 89 82 108 80Z" />
        </g>
      </g>
    ),
    name: "crane",
  },
] as const;

let nextScene = 0;

export const InboxZeroArt = () => {
  // oxlint-disable-next-line react/hook-use-state -- Keep this scene through cache updates and advance only on a new mount.
  const [index] = useState(nextScene);
  useEffect(() => {
    nextScene = (index + 1) % scenes.length;
  }, [index]);
  const scene = scenes[index];
  return (
    <svg
      aria-hidden="true"
      className="mb-3 block shrink-0 overflow-visible"
      data-inbox-zero-art={scene.name}
      focusable="false"
      width={176}
      height={128}
      viewBox="0 0 176 128"
      fill="var(--panel)"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
      onPointerMove={scene.name === "box" ? followPointer : undefined}
      onPointerDown={scene.name === "box" ? followPointer : undefined}
      onPointerLeave={scene.name === "box" ? settleSheets : undefined}
      onPointerCancel={scene.name === "box" ? settleSheets : undefined}
    >
      {scene.art}
    </svg>
  );
};
