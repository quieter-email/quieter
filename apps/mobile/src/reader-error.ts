export const mailErrorMessage = (
  error: unknown,
  fallback = "Something went wrong. Please try again."
): string =>
  error instanceof Error &&
  "status" in error &&
  typeof error.status === "number" &&
  error.status >= 400 &&
  error.status < 500 &&
  error.message.trim()
    ? error.message
    : fallback;
