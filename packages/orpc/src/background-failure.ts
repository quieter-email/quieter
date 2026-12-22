const reportedErrorTypes = new Set([
  "AbortError",
  "AI_APICallError",
  "AI_JSONParseError",
  "AI_NoObjectGeneratedError",
  "AI_NoOutputGeneratedError",
  "AI_RetryError",
  "AI_TypeValidationError",
  "DrizzleQueryError",
  "GmailApiError",
  "ORPCError",
  "PostgresError",
  "RangeError",
  "SyntaxError",
  "TimeoutError",
  "TypeError",
  "ZodError",
]);

export const backgroundFailureTags = (error: unknown, startedAt: number) => {
  let current = error;
  let errorType = "Error";
  let sqlState: string | undefined;
  let statusCode: number | undefined;
  // Wrapped exceptions can contain private payloads, even in their names.
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (reportedErrorTypes.has(current.name)) {
      errorType = current.name;
    }
    if (
      current.name === "PostgresError" &&
      "code" in current &&
      typeof current.code === "string" &&
      /^[A-Z0-9]{5}$/u.test(current.code)
    ) {
      sqlState = current.code;
    }
    const status: unknown =
      Reflect.get(current, "statusCode") ?? Reflect.get(current, "status");
    if (
      typeof status === "number" &&
      Number.isInteger(status) &&
      status >= 400 &&
      status <= 599
    ) {
      statusCode = status;
    }
    current = "lastError" in current ? current.lastError : current.cause;
  }
  return {
    elapsedSeconds: Math.min(
      120,
      Math.floor((performance.now() - startedAt) / 1000)
    ),
    errorType,
    sqlState,
    statusCode,
  };
};
