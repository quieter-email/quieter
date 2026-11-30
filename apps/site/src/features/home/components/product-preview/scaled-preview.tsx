"use client";

import { cn } from "@quieter/ui/cn";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

/**
 * Renders product UI at its natural app size and scales it to the width of
 * its frame, so the picture keeps the app's real density at every viewport.
 * Previews are inert: they never take focus or reach assistive technology.
 */
export const ScaledPreview = ({
  baseWidth,
  children,
  className,
  initialScale,
}: {
  baseWidth: number;
  children: ReactNode;
  className?: string;
  initialScale: number;
}) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(initialScale);

  useEffect((): (() => void) | undefined => {
    const frame = frameRef.current;
    if (frame === null) {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined && entry.contentRect.width > 0) {
        setScale(entry.contentRect.width / baseWidth);
      }
    });
    observer.observe(frame);
    return () => {
      observer.disconnect();
    };
  }, [baseWidth]);

  const style: CSSProperties & { "--preview-scale": number } = {
    "--preview-scale": scale,
  };

  return (
    <div
      aria-hidden
      className={cn("home-scaled-preview", className)}
      inert
      ref={frameRef}
      // oxlint-disable-next-line shadcn/no-inline-styles -- The scale follows the measured frame width.
      style={style}
    >
      <div className="home-scaled-preview-content">{children}</div>
    </div>
  );
};
