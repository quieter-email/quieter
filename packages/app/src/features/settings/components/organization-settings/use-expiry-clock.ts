"use client";

import { useEffect, useState } from "react";

export const useExpiryClock = (
  items: readonly { expiresAt: Date | string | null }[],
  refreshInterval = 2_147_483_647
) => {
  const [tick, setTick] = useState(0);
  // oxlint-disable-next-line react/purity -- Newly loaded entries may have expired since the last timer tick.
  const now = Date.now();
  let nextExpiry = Infinity;
  for (const { expiresAt } of items) {
    if (expiresAt === null) {
      continue;
    }
    const expires = new Date(expiresAt).getTime();
    if (expires > now) {
      nextExpiry = Math.min(nextExpiry, expires);
    }
  }

  useEffect(() => {
    const refresh = () => {
      setTick((current) => current + 1);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refresh();
      }
    };
    const timeout = Number.isFinite(nextExpiry)
      ? window.setTimeout(
          refresh,
          Math.max(0, Math.min(nextExpiry - Date.now(), refreshInterval))
        )
      : undefined;
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [nextExpiry, refreshInterval, tick]);

  return now;
};
