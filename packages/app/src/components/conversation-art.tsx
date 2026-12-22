import { useId, useState } from "react";

import "./conversation-art.css";

const sheet =
  "M29.4 39.2C58 52.5 92 43 103.3 16.3Q104.2 14.2 105.9 15.7L131.7 37.9Q133.2 39.2 132.2 40.9C114 70 84 78 60 67.4C54.5 65 51.5 62.6 47.5 58.9L28.2 40.5Q26.2 37.7 29.4 39.2Z";

type ConversationScene = "last-light" | "updraft";

export const ConversationArt = ({
  scene: fixedScene,
}: {
  /** Random when left out. */
  scene?: ConversationScene;
}) => {
  const gradient = useId();
  // oxlint-disable-next-line react/hook-use-state -- Keep the random choice until the reading pane returns to idle.
  const [randomScene] = useState<ConversationScene>(() =>
    Math.random() < 0.5 ? "last-light" : "updraft"
  );
  const scene = fixedScene ?? randomScene;
  return (
    <svg
      aria-hidden="true"
      data-conversation-art={scene}
      className="mx-auto mb-3 block"
      width="126"
      height="87"
      viewBox="0 0 160 110"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {scene === "last-light" ? (
        <>
          <defs>
            <linearGradient id={gradient} x1=".42" y1="0" x2=".5" y2="1">
              <stop data-tone="sun" />
              <stop offset=".46" data-tone="glow" />
              <stop
                offset="1"
                stopColor="var(--theme-accent, var(--q-purple))"
              />
            </linearGradient>
          </defs>
          <path d="M48 54a32 32 0 0 1 64 0Z" fill={`url(#${gradient})`} />
          <path d="M23 54h114" stroke="currentColor" strokeWidth="1.8" />
          <g data-tone="reflection" strokeWidth="1.85">
            <path d="M44 61h21m8 0h24m8 0h11M56 68h24m8 0h17" />
            <path d="M65 75h7m8 0h16M74 82h12" opacity=".8" />
            <path
              d="M34 68h12m68 0h9M50 75h6m49 0h5"
              opacity=".42"
              strokeWidth="1.5"
            />
          </g>
        </>
      ) : (
        <>
          <defs>
            <linearGradient id={gradient} x1="0" y1=".3" x2="1" y2=".6">
              <stop data-tone="curl" />
              <stop offset=".68" stopColor="var(--panel)" />
            </linearGradient>
          </defs>
          <g stroke="currentColor" strokeWidth="1.5">
            <path d={sheet} transform="translate(0 21)" data-tone="bottom" />
            <path d={sheet} transform="translate(0 10.5)" data-tone="middle" />
            <path d={sheet} fill={`url(#${gradient})`} />
          </g>
        </>
      )}
    </svg>
  );
};
