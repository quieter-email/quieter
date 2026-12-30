import { ORPCError } from "@orpc/server";
import {
  LimitedJsonRequestError,
  readLimitedJsonRequest,
} from "@quieter/env/http";
import { serverEnv } from "@quieter/env/server";
import { signMailPayload, verifyMailPayload } from "@quieter/mail/updates";
import { reportError } from "@quieter/observability";
import { z } from "zod";

import { databaseAuthority } from "./authority";
import type { Authority } from "./authority";
import { productionTeamEnvironment } from "./team-authority";
import type { TeamRequest, TeamStatus } from "./team-authority";

export const GMAIL_LIVE_PATH = "/gmail/live";
const environment = z.enum(["production", "staging"]);
const subject = z.string().min(1).max(255);
const envelope = {
  expiresAt: z.int().positive(),
  purpose: z.literal("gmail-live"),
};
const requestSchema = z.discriminatedUnion("call", [
  z.strictObject({
    ...envelope,
    call: z.literal("enter"),
    permitId: z.uuid(),
    subject,
  }),
  z.strictObject({ ...envelope, call: z.literal("leave"), permitId: z.uuid() }),
  z.strictObject({ ...envelope, call: z.literal("read"), subject }),
  z.strictObject({
    ...envelope,
    actorEmail: z.email().max(320).nullable(),
    call: z.literal("team"),
    organizationId: z.string().min(1).max(255),
    subjects: z.array(subject).max(1000),
    to: environment.optional(),
  }),
  z.strictObject({
    ...envelope,
    call: z.literal("move"),
    subject,
    to: environment,
  }),
]);
const admission = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("elsewhere") }),
  z.strictObject({ kind: z.literal("waiting"), retryAt: z.int().positive() }),
  z.strictObject({ epoch: z.int().nonnegative(), kind: z.literal("granted") }),
]);
const wireStatus = z.strictObject({
  canMove: z.boolean(),
  epoch: z.int().nonnegative(),
  finishingBy: z.iso.datetime().nullable(),
  holder: environment,
});

const teamStatus = wireStatus
  .omit({ epoch: true })
  .extend({
    epochs: z.array(z.strictObject({ epoch: z.int().nonnegative(), subject })),
  })
  .nullable();
const TEAM_BODY_LIMIT = 64 * 1024;
const LEGACY_PROBE = "quieter:team-environment:probe";

export const answerGmailLiveCall = async (
  request: Request,
  secret?: string,
  options?: {
    onProductionWake?: (mailboxId: string) => void | Promise<void>;
    runWithDb?: (run: () => Promise<Response>) => Promise<Response>;
  }
) => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production" || !secret?.trim()) {
    return new Response(null, { status: 503 });
  }
  if (request.method !== "POST") {
    return new Response(null, { status: 405 });
  }
  try {
    const body = await readLimitedJsonRequest(
      request,
      request.headers.get("x-mail-scope") === "team" ? TEAM_BODY_LIMIT : 4096
    );
    if (
      !(await verifyMailPayload(
        JSON.stringify(body),
        request.headers.get("x-mail-signature") ?? "",
        secret
      ))
    ) {
      return new Response(null, { status: 401 });
    }
    const parsed = requestSchema.safeParse(body);
    const now = Date.now();
    if (
      !parsed.success ||
      parsed.data.expiresAt <= now ||
      parsed.data.expiresAt > now + 30_000
    ) {
      return new Response(null, { status: 400 });
    }
    const input = parsed.data;
    const run = async () => {
      const authority = databaseAuthority("staging", options?.onProductionWake);
      switch (input.call) {
        case "enter": {
          return Response.json(admission.parse(await authority.enter(input)));
        }
        case "leave": {
          await authority.leave(input);
          return Response.json(null);
        }
        case "team": {
          return Response.json(
            teamStatus.parse(
              await productionTeamEnvironment(
                "staging",
                input,
                options?.onProductionWake
              )
            )
          );
        }
        case "read": {
          if (input.subject === LEGACY_PROBE) {
            return new Response(null, { status: 409 });
          }
          return Response.json(wireStatus.parse(await authority.read(input)));
        }
        case "move": {
          return Response.json(wireStatus.parse(await authority.move(input)));
        }
        default: {
          input satisfies never;
          return new Response(null, { status: 400 });
        }
      }
    };
    return await (options?.runWithDb ? options.runWithDb(run) : run());
  } catch (error) {
    if (error instanceof LimitedJsonRequestError) {
      return new Response(null, { status: error.status });
    }
    if (
      error instanceof ORPCError &&
      (error.code === "BAD_REQUEST" || error.code === "FORBIDDEN")
    ) {
      return new Response(null, { status: error.status });
    }
    reportError(error, { operation: "gmail-live:answer" });
    return new Response(null, { status: 503 });
  }
};

export const productionAuthority = ({
  url,
  secret,
}: {
  url: string;
  secret: string;
}): Authority & {
  team: (input: TeamRequest) => Promise<TeamStatus | null>;
} => {
  const send = async (input: Record<string, unknown>) => {
    const body = JSON.stringify(
      requestSchema.parse({
        ...input,
        expiresAt: Date.now() + 30_000,
        purpose: "gmail-live",
      })
    );
    const response = await fetch(url, {
      body,
      headers: {
        "content-type": "application/json",
        ...(input.call === "team" ? { "x-mail-scope": "team" } : {}),
        "x-mail-signature": await signMailPayload(body, secret),
      },
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      if (response.status === 403) {
        throw new ORPCError("FORBIDDEN");
      }
      if (response.status === 400) {
        throw new ORPCError("BAD_REQUEST");
      }
      throw new ORPCError("SERVICE_UNAVAILABLE");
    }
    return await readLimitedJsonRequest(
      response,
      input.call === "team" ? TEAM_BODY_LIMIT : 4096
    );
  };
  return {
    async enter(input) {
      return admission.parse(await send({ call: "enter", ...input }));
    },
    async leave({ permitId }) {
      z.null().parse(await send({ call: "leave", permitId }));
    },
    async move(input) {
      return wireStatus.parse(await send({ call: "move", ...input }));
    },
    async read(input) {
      return wireStatus.parse(await send({ call: "read", ...input }));
    },
    async team(input) {
      try {
        return teamStatus.parse(await send({ call: "team", ...input }));
      } catch (error) {
        if (
          input.to ||
          !(error instanceof ORPCError && error.code === "BAD_REQUEST")
        ) {
          throw error;
        }
        // During the first rollout only the old dispatch Worker accepts this
        // reserved subject. Require it to confirm every account before access.
        const probe = wireStatus.parse(
          await send({ call: "read", subject: LEGACY_PROBE })
        );
        if (probe.holder !== "staging" || probe.canMove) {
          throw error;
        }
        const states = await Promise.all(
          input.subjects.map(async (googleSubject) =>
            wireStatus.parse(
              await send({ call: "read", subject: googleSubject })
            )
          )
        );
        return {
          canMove: false,
          epochs: [],
          finishingBy: null,
          holder: states.every((row) => row.holder === "staging")
            ? "staging"
            : "production",
        };
      }
    },
  };
};
