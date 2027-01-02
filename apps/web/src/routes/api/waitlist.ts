import { waitlistFormIds } from "@quieter/app/lib/waitlist-outcome";
import {
  getWaitlistSubmissionRateLimit,
  tooManyApiRequests,
} from "@quieter/orpc/http-rate-limits";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import {
  FormDataRequestTooLargeError,
  PUBLIC_FORM_BODY_LIMIT_BYTES,
  readLimitedFormData,
} from "#/lib/limited-form-data.server";
import { reportServerError } from "#/lib/server-error-reporting";

const redirectWaitlist = (
  status: "closed" | "failed" | "invalid" | "joined" | "limited",
  source: "closing" | "hero",
  rateHeaders?: Headers
) => {
  const search = new URLSearchParams({ source, waitlist: status });
  const headers = new Headers(rateHeaders);
  const retryAfter = headers.get("retry-after");
  if (status === "limited" && retryAfter !== null) {
    search.set("retryAfter", retryAfter);
  }
  headers.delete("content-type");
  headers.set("cache-control", "no-store");
  headers.set("location", `/home?${search}#${waitlistFormIds[source]}`);
  return new Response(null, { headers, status: 303 });
};

export const Route = createFileRoute("/api/waitlist")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { serverEnv } = await import("@quieter/env/server");
        if (serverEnv.QUIETER_SELF_HOSTED === true) {
          return new Response("Not Found", { status: 404 });
        }
        const contentType =
          request.headers.get("content-type")?.toLowerCase() ?? "";
        if (
          !contentType.startsWith("application/x-www-form-urlencoded") &&
          !contentType.startsWith("multipart/form-data")
        ) {
          return Response.json(
            { message: "Submit the waitlist form using form data." },
            { status: 415 }
          );
        }

        const wantsJson = (request.headers.get("accept") ?? "").includes(
          "application/json"
        );
        const limit = await getWaitlistSubmissionRateLimit(request);
        if (!limit.result.allowed) {
          try {
            await request.body?.cancel();
          } catch {
            // A transport cancellation failure must not replace the rejection.
          }
          const limited = tooManyApiRequests(limit);
          return wantsJson
            ? limited
            : redirectWaitlist("limited", "hero", limited.headers);
        }

        let formData: FormData | null = null;
        try {
          formData = await readLimitedFormData(
            request,
            PUBLIC_FORM_BODY_LIMIT_BYTES
          );
        } catch (error) {
          if (error instanceof FormDataRequestTooLargeError) {
            return new Response("Request body too large.", { status: 413 });
          }
          // A malformed form is handled as an invalid submission.
        }
        const source =
          formData?.get("source") === "closing" ? "closing" : "hero";
        const email = z.email().trim().safeParse(formData?.get("email"));

        if (!email.success) {
          return wantsJson
            ? Response.json(
                { message: "Enter a valid email address.", status: "invalid" },
                { status: 400 }
              )
            : redirectWaitlist("invalid", source);
        }

        const { recordWaitlistSignup } = await import("@quieter/orpc/waitlist");
        try {
          const signup = await recordWaitlistSignup(email.data);
          if (signup.status === "closed") {
            return wantsJson
              ? Response.json(
                  {
                    message: "The waitlist is paused. Please check back later.",
                    status: signup.status,
                  },
                  { status: 503 }
                )
              : redirectWaitlist("closed", source);
          }
          return wantsJson
            ? Response.json(signup)
            : redirectWaitlist("joined", source);
        } catch {
          reportServerError(
            new Error("Waitlist storage unavailable."),
            "waitlist"
          );
          return wantsJson
            ? Response.json({ status: "failed" }, { status: 503 })
            : redirectWaitlist("failed", source);
        }
      },
    },
  },
});
