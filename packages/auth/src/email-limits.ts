import {
  consumeRateLimit,
  getClientNetwork,
} from "@quieter/database/rate-limit";
import { APIError } from "better-auth/api";
import { z } from "zod";

const HOUR_MS = 3_600_000;

/** The address that each endpoint sends an email to. */
const emailTargets: Record<string, z.ZodType<string>> = {
  "/change-email": z
    .object({ newEmail: z.email() })
    .transform(({ newEmail }) => newEmail),
  "/send-verification-email": z
    .object({ email: z.email() })
    .transform(({ email }) => email),
  "/sign-in/magic-link": z
    .object({ email: z.email() })
    .transform(({ email }) => email),
};

/**
 * Anyone can ask for these emails. The limit for one sender comes first, so a
 * stranger cannot easily use up the emails an address may get and lock its
 * owner out.
 */
export const consumeAuthEmail = async (
  path: string,
  body: unknown,
  headers: Headers | undefined
) => {
  const address = emailTargets[path]?.safeParse(body).data?.toLowerCase();
  if (address === undefined) {
    return;
  }
  const sender = getClientNetwork(
    headers?.get("cf-connecting-ip")?.trim() || "unknown"
  );
  const limits = [
    { key: `auth-email:from:${sender}`, limit: 120, windowMs: HOUR_MS },
    {
      key: `auth-email:pair:${sender}:${address}`,
      limit: 6,
      windowMs: HOUR_MS,
    },
    {
      key: `auth-email:to:${address}`,
      limit: 40,
      windowMs: 24 * HOUR_MS,
    },
  ];
  for (const limit of limits) {
    const { allowed } = await consumeRateLimit(limit);
    if (!allowed) {
      throw new APIError("TOO_MANY_REQUESTS", {
        message: "Too many emails were requested. Try again later.",
      });
    }
  }
};
