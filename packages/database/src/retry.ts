import { setTimeout as sleep } from "node:timers/promises";

const connectionErrorCodes = new Set([
  "08006",
  "57P01",
  "57P02",
  "57P03",
  "CONNECTION_CLOSED",
  "CONNECT_TIMEOUT",
  "ECONNRESET",
  "EPIPE",
]);

export const isDatabaseConnectionError = (error: unknown) => {
  let cause: unknown = error;
  const seen = new Set<Error>();
  while (cause instanceof Error && !seen.has(cause)) {
    seen.add(cause);
    const code: unknown = Reflect.get(cause, "code");
    if (
      (typeof code === "string" && connectionErrorCodes.has(code)) ||
      cause.message === "Egress connection severed outside of Hyperdrive" ||
      (code === undefined && cause.message === "Network connection lost.")
    ) {
      return true;
    }
    const { cause: nextCause } = cause;
    cause = nextCause;
  }
  return false;
};

// Only use for standalone queries that remain safe if the first attempt committed.
// Postgres.js reconnects on the next query; never replay provider calls or transactions.
export const retryIdempotentDatabaseQuery = async <Result>(
  run: () => Promise<Result>
): Promise<Result> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 2 || !isDatabaseConnectionError(error)) {
        throw error;
      }
      await sleep(100 * 2 ** attempt);
    }
  }
};
