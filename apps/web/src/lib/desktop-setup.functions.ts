import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

export const desktopSetupSearch = z.object({
  attempt: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
  ticket: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/u)
    .optional(),
});

export const inspectSetup = createServerFn({ method: "GET" })
  .validator(desktopSetupSearch)
  .handler(async ({ data }) => {
    const { getBrowserSetupResult, inspectDesktopSetup } =
      await import("@quieter/orpc/desktop-setup");
    const { headers } = getRequest();
    if (data.ticket) {
      return await inspectDesktopSetup(headers, data.ticket);
    }
    const result = data.attempt
      ? await getBrowserSetupResult(headers, data.attempt)
      : "expired";
    return { status: result } as const;
  });

export const redeemSetup = createServerFn({ method: "POST" })
  .validator(z.string().regex(/^[A-Za-z0-9_-]{43}$/u))
  .handler(async ({ data }) => {
    const { redeemDesktopSetup } = await import("@quieter/orpc/desktop-setup");
    return await redeemDesktopSetup(getRequest().headers, data);
  });
