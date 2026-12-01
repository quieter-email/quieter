export type WaitlistOutcome =
  | { status: "accepted" | "closed" | "failed" | "invalid" }
  | { status: "limited"; retryAfter: string | null };

const waitlistMessages = {
  accepted: "You're on the waitlist.",
  closed: "The waitlist is paused. Please check back later.",
  failed: "We couldn't add you to the waitlist. Please try again.",
  invalid: "Enter a valid email address.",
} as const;

export const waitlistOutcomeMessage = (outcome: WaitlistOutcome): string => {
  if (outcome.status !== "limited") {
    return waitlistMessages[outcome.status];
  }

  const { retryAfter } = outcome;
  const seconds =
    retryAfter !== null && /^\d+$/u.test(retryAfter)
      ? Number(retryAfter)
      : (Date.parse(retryAfter ?? "") - Date.now()) / 1000;
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const units = minutes === 1 ? "minute" : "minutes";
  const wait = Number.isFinite(minutes)
    ? `in about ${minutes} ${units}`
    : "later";
  return `Too many waitlist attempts from this connection. Try again ${wait}.`;
};

export const waitlistFormIds = {
  closing: "closing-waitlist",
  hero: "waitlist",
} as const;

export type WaitlistFormSource = keyof typeof waitlistFormIds;
