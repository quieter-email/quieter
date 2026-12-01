import { waitlistFormIds } from "@quieter/app/lib/waitlist-outcome";
import {
  getWaitlistSubmissionRateLimit,
  tooManyApiRequests,
} from "@quieter/orpc/http-rate-limits";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { reportServerError } from "#/lib/server-error-reporting";

export const Route = createFileRoute("/api/waitlist")({
  server: {
    handlers: {
      POST: async ({ request }) => {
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

        let formData: FormData | null = null;
        try {
          formData = await request.formData();
        } catch {
          // A malformed form is handled as an invalid submission.
        }
        const source =
          formData?.get("source") === "closing" ? "closing" : "hero";
        const wantsJson = (request.headers.get("accept") ?? "").includes(
          "application/json"
        );
        const redirect = (
          status: "closed" | "failed" | "invalid" | "joined" | "limited",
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
        const email = z.email().trim().safeParse(formData?.get("email"));

        if (!email.success) {
          return wantsJson
            ? Response.json(
                { message: "Enter a valid email address.", status: "invalid" },
                { status: 400 }
              )
            : redirect("invalid");
        }

        const limit = await getWaitlistSubmissionRateLimit(request);
        if (!limit.result.allowed) {
          const limited = tooManyApiRequests(limit);
          return wantsJson ? limited : redirect("limited", limited.headers);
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
              : redirect("closed");
          }
          return wantsJson ? Response.json(signup) : redirect("joined");
        } catch {
          reportServerError(
            new Error("Waitlist storage unavailable."),
            "waitlist"
          );
          return wantsJson
            ? Response.json({ status: "failed" }, { status: 503 })
            : redirect("failed");
        }
      },
    },
  },
});
