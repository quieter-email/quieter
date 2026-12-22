const resetMessages = new Set([
  "Durable Object storage operation exceeded timeout which caused object to be reset.",
  "Connection closed: this Durable Object instance is no longer active. Reconnect or retry the request.",
]);

// Only replay safe operations. Each attempt must acquire a fresh stub.
export const retryDurableObject = async <T>(
  run: () => Promise<T>,
  operation?: "finish"
): Promise<T> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const objectError = typeof error === "object" && error !== null;
      const retryable =
        objectError &&
        ("retryable" in error
          ? error.retryable === true
          : error instanceof Error && resetMessages.has(error.message));
      if (
        attempt >= 2 ||
        (objectError && "overloaded" in error && error.overloaded === true) ||
        (!(operation === "finish" && attempt === 0) && !retryable)
      ) {
        throw error;
      }
      await scheduler.wait(100 * 2 ** attempt * (1 + Math.random()));
    }
  }
};
