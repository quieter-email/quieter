export const FRESH_DISCOVERY_LOOKBACK_MS = 2 * 60 * 60_000;

// Allow another half hour for delayed notifications after a handoff.
export const isWithinLiveDiscoveryWindow = (liveSince?: Date | null) =>
  !!liveSince &&
  Date.now() - liveSince.getTime() < FRESH_DISCOVERY_LOOKBACK_MS + 30 * 60_000;
