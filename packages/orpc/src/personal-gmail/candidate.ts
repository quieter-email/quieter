import { AsyncLocalStorage } from "node:async_hooks";

import { ORPCError } from "@orpc/server";
import type { MailAutoLabelCandidate } from "@quieter/ai/classify-gmail-message";
import { readLimitedJsonRequest } from "@quieter/env/http";
import { serverEnv } from "@quieter/env/server";
import { partitionAutoLabelCandidates } from "@quieter/mail/auto-label-matching";
import type { z } from "zod";

import {
  candidateOrigin,
  decisionResponse,
  maxDecisionBytes,
} from "./candidate-contract";
import type { decisionRequest } from "./candidate-contract";
import { getPersonalGmailRoute, withPersonalGmailOperation } from "./ownership";

type Candidate = {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
};
type Decision = z.infer<typeof decisionRequest>;
type CandidateRoute = Extract<
  Awaited<ReturnType<typeof getPersonalGmailRoute>>,
  { kind: "candidate" }
>;

const service = new AsyncLocalStorage<Candidate | undefined>();

const isService = (value: unknown): value is Candidate =>
  typeof value === "object" &&
  value !== null &&
  "fetch" in value &&
  typeof value.fetch === "function";

export const withPersonalGmailCandidate = <T>(env: object, run: () => T) => {
  const binding: unknown = Reflect.get(env, "PersonalGmailCandidate");
  return service.run(isService(binding) ? binding : undefined, run);
};

export const tryMailboxMaintenance = async <T>(
  mailboxId: string,
  run: () => Promise<T>
): Promise<T | null> => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production") {
    return await run();
  }
  let started = false;
  try {
    return await withPersonalGmailOperation(
      { mailboxId, source: "background" },
      async () => {
        started = true;
        return await run();
      }
    );
  } catch (error) {
    if (!started && error instanceof ORPCError && error.code === "CONFLICT") {
      return null;
    }
    throw error;
  }
};

const connectCandidate = async (
  worker: unknown,
  buildId: string,
  signal: AbortSignal
) => {
  if (!isService(worker) || !/^[a-f0-9]{40}$/u.test(buildId)) {
    throw new Error("Personal Gmail candidate is unavailable.");
  }
  const url = `${candidateOrigin}/${buildId}`;
  const probe = await worker.fetch(url, {
    method: "HEAD",
    redirect: "manual",
    signal,
  });
  if (!probe.ok || probe.headers.get("x-quieter-build") !== buildId) {
    throw new Error("Personal Gmail candidate version mismatch.");
  }
  return async (input: Decision) => {
    const body = JSON.stringify(input);
    if (new TextEncoder().encode(body).length > maxDecisionBytes) {
      throw new Error("Personal Gmail decision input is too large.");
    }
    const response = await worker.fetch(url, {
      body,
      headers: { "content-type": "application/json" },
      method: "POST",
      redirect: "manual",
      signal,
    });
    if (!response.ok || response.headers.get("x-quieter-build") !== buildId) {
      throw new Error("Personal Gmail candidate decision failed.");
    }
    const result = decisionResponse.safeParse(
      await readLimitedJsonRequest(response, maxDecisionBytes).catch(() => null)
    );
    if (
      !result.success ||
      result.data.epoch !== input.epoch ||
      result.data.kind !== input.kind
    ) {
      throw new Error("Personal Gmail candidate response is invalid.");
    }
    return result.data;
  };
};

export const probePersonalGmailCandidate = async (
  env: object,
  buildId: string
) => {
  const request = await connectCandidate(
    Reflect.get(env, "PersonalGmailCandidate"),
    buildId,
    AbortSignal.timeout(5000)
  );
  // A HEAD verifies the pin. Exercise both decision paths before handing off real mail.
  const message = { from: "probe@example.invalid", subject: "Readiness check" };
  const [labels, action] = await Promise.all([
    request({
      epoch: 0,
      kind: "labels",
      labels: [
        {
          domains: [],
          enabled: true,
          keywordScope: "subject",
          keywords: ["readiness"],
          matchMode: "all",
          prompt: "",
          senders: [],
        },
        null,
      ],
      message,
    }),
    request({
      eligibility: {
        bodyIncludes: [],
        sender: { addresses: [message.from], kind: "addresses" },
        subjectIncludes: ["readiness"],
      },
      epoch: 0,
      kind: "action",
      message,
    }),
  ]);
  return (
    labels.kind === "labels" &&
    labels.deterministic.length === 1 &&
    labels.deterministic[0] === "0" &&
    labels.ai.length === 1 &&
    labels.ai[0] === "1" &&
    action.kind === "action" &&
    action.eligible
  );
};

export const personalGmailReadinessResponse = async (
  env: object,
  build: string | null
): Promise<Response> => {
  if (
    !build ||
    serverEnv.QUIETER_DEPLOYMENT_ENV !== "production" ||
    build !== serverEnv.QUIETER_PERSONAL_BUILD_ID ||
    !serverEnv.QUIETER_PERSONAL_GMAIL_SUBJECT ||
    !(await probePersonalGmailCandidate(env, build).catch(() => false))
  ) {
    return new Response(null, { status: 503 });
  }
  return new Response(null, {
    headers: { "x-quieter-build": build },
    status: 204,
  });
};

const decide = async (
  mailboxId: string,
  route: CandidateRoute,
  input: Decision
) => {
  const request = await connectCandidate(
    service.getStore(),
    route.buildId,
    AbortSignal.timeout(10_000)
  );
  const result = await request(input);
  const current = await getPersonalGmailRoute(mailboxId);
  if (
    current.kind !== "candidate" ||
    current.buildId !== route.buildId ||
    current.epoch !== route.epoch
  ) {
    throw new Error("Personal Gmail ownership changed.");
  }
  return result;
};

export const candidateAllowsAction = async (
  mailboxId: string,
  {
    eligibility,
    message,
  }: Pick<Extract<Decision, { kind: "action" }>, "eligibility" | "message">
) => {
  const route = await getPersonalGmailRoute(mailboxId);
  if (route.kind === "production") {
    return true;
  }
  if (route.kind === "paused") {
    throw new Error("Personal Gmail is paused.");
  }
  const result = await decide(mailboxId, route, {
    eligibility,
    epoch: route.epoch,
    kind: "action",
    message: {
      bodyText:
        (eligibility?.bodyIncludes.length ?? 0) > 0
          ? message.bodyText
          : undefined,
      from: eligibility ? message.from : undefined,
      subject:
        (eligibility?.subjectIncludes.length ?? 0) > 0
          ? message.subject
          : undefined,
    },
  });
  if (result.kind !== "action") {
    throw new Error("Expected an Action decision.");
  }
  return result.eligible;
};

export const chooseAutoLabelCandidates = async (
  mailboxId: string,
  labels: MailAutoLabelCandidate[],
  message: Parameters<typeof partitionAutoLabelCandidates>[1]
) => {
  const route = await getPersonalGmailRoute(mailboxId);
  if (route.kind === "paused") {
    throw new Error("Personal Gmail is paused.");
  }
  const approved = partitionAutoLabelCandidates(labels, message);
  if (route.kind === "production") {
    return approved;
  }
  const rules = labels.map(({ autoLabel }) =>
    autoLabel ? { ...autoLabel, prompt: autoLabel.prompt ? "ai" : "" } : null
  );
  const recipients = rules.some((rule) => (rule?.recipients?.length ?? 0) > 0);
  const body = rules.some(
    (rule) =>
      rule !== null &&
      rule.keywords.length > 0 &&
      rule.keywordScope !== "subject"
  );
  const result = await decide(mailboxId, route, {
    epoch: route.epoch,
    kind: "labels",
    labels: rules,
    message: {
      bcc: recipients ? message.bcc : undefined,
      bodyHtml:
        body && !message.bodyText?.trim() ? message.bodyHtml : undefined,
      bodyText: body ? message.bodyText : undefined,
      cc: recipients ? message.cc : undefined,
      from: rules.some(
        (rule) =>
          rule !== null && (rule.senders.length > 0 || rule.domains.length > 0)
      )
        ? message.from
        : undefined,
      snippet:
        body && !message.bodyText?.trim() && !message.bodyHtml
          ? message.snippet
          : undefined,
      subject: rules.some(
        (rule) =>
          rule !== null &&
          rule.keywords.length > 0 &&
          rule.keywordScope !== "body"
      )
        ? message.subject
        : undefined,
      to: recipients ? message.to : undefined,
    },
  });
  if (result.kind !== "labels") {
    throw new Error("Expected a label decision.");
  }
  // The candidate can narrow eligible rules, but cannot bypass a required AI check.
  const indexes = new Map(labels.map(({ id }, index) => [id, String(index)]));
  const select = (eligible: string[], choices: string[]) => {
    const allowed = new Set(eligible.map((id) => indexes.get(id)));
    const selected = new Set(choices);
    if (
      choices.length !== selected.size ||
      choices.some((index) => !allowed.has(index))
    ) {
      throw new Error("Unapproved personal Gmail label decision.");
    }
    return new Set(
      eligible.filter((id) => selected.has(indexes.get(id) ?? ""))
    );
  };
  const ai = select(
    approved.aiLabels.map(({ id }) => id),
    result.ai
  );
  return {
    aiLabels: approved.aiLabels.filter(({ id }) => ai.has(id)),
    deterministicLabelIds: [
      ...select(approved.deterministicLabelIds, result.deterministic),
    ],
  };
};
