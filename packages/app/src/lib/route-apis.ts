import { getRouteApi } from "@tanstack/react-router";
import { z } from "zod";

const gmailErrorSchema = z.object({ message: z.string(), status: z.number() });

export const workspaceRouteApi = getRouteApi("/_app");
export const inboxRouteApi = getRouteApi("/_app/");

/** The message a failed Gmail connection left for the page it returned to. */
export const extractRouteGmailError = (
  matches: readonly { loaderData?: unknown }[]
) => {
  for (const { loaderData } of matches) {
    if (
      typeof loaderData === "object" &&
      loaderData !== null &&
      "gmailError" in loaderData
    ) {
      return gmailErrorSchema.safeParse(loaderData.gmailError).data ?? null;
    }
  }
  return null;
};
