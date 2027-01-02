import { createHash } from "node:crypto";

import { serverEnv } from "@quieter/env/server";
import { verifyOpenTrackingToken } from "@quieter/mail/tracking";
import { consumeRateLimit } from "@quieter/orpc/abuse-protection";

import { reportServerError } from "../public-http/runtime";

const TRANSPARENT_GIF = Uint8Array.from(
  Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64"
  )
);

const gifResponse = () =>
  new Response(TRANSPARENT_GIF, {
    headers: {
      // Mail clients and privacy proxies cache aggressively; never let a
      // cached marker stand in for a fresh load.
      "cache-control": "no-store, private",
      "content-type": "image/gif",
      "cross-origin-resource-policy": "cross-origin",
    },
  });

export const handleMailOpenMarker = async (
  token: string,
  head: boolean
): Promise<Response> => {
  if (
    head ||
    (serverEnv.QUIETER_SELF_HOSTED === true &&
      serverEnv.QUIETER_SELF_HOST_MANAGED !== true)
  ) {
    return gifResponse();
  }
  const secret = serverEnv.BETTER_AUTH_SECRET;
  const messageHeaderId =
    token !== "" && secret !== undefined && secret !== ""
      ? verifyOpenTrackingToken(token, secret)
      : null;

  if (messageHeaderId === null) {
    return gifResponse();
  }

  try {
    const rateLimit = await consumeRateLimit({
      key: `open-marker:${createHash("sha256").update(token).digest("hex")}`,
      limit: 60,
      windowMs: 60_000,
    });
    if (!rateLimit.allowed) {
      return gifResponse();
    }
    const { recordOrganizationMailMarkerLoad } =
      await import("@quieter/orpc/organization-mail-delivery");
    await recordOrganizationMailMarkerLoad({
      messageHeaderId,
      occurredAt: new Date(),
    });
  } catch (error) {
    reportServerError(error, "open-tracking-marker");
  }

  return gifResponse();
};
