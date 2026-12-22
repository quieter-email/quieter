import { AsyncLocalStorage } from "node:async_hooks";

import { ORPCError } from "@orpc/server";
import type { MailAutoLabelCandidate } from "@quieter/ai/classify-gmail-message";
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

export const probePersonalGmailCandidate = async (
  env: object,
  buildId: string
) => {
  const binding: unknown = Reflect.get(env, "PersonalGmailCandidate");
  if (!isService(binding) || !/^[a-f0-9]{40}$/u.test(buildId)) {
    return false;
  }
  const response = await binding.fetch(`${candidateOrigin}/${buildId}`, {
    method: "HEAD",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  return response.ok && response.headers.get("x-quieter-build") === buildId;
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

const decide = async (
  mailboxId: string,
  route: CandidateRoute,
  input: Decision
) => {
  const worker = service.getStore();
  if (!worker || !/^[a-f0-9]{40}$/u.test(route.buildId)) {
    throw new Error("Personal Gmail candidate is unavailable.");
  }
  const url = `${candidateOrigin}/${route.buildId}`;
  const body = JSON.stringify(input);
  if (new TextEncoder().encode(body).length > maxDecisionBytes) {
    throw new Error("Personal Gmail decision input is too large.");
  }
  const signal = AbortSignal.timeout(10_000);
  const probe = await worker.fetch(url, {
    method: "HEAD",
    redirect: "manual",
    signal,
  });
  if (!probe.ok || probe.headers.get("x-quieter-build") !== route.buildId) {
    throw new Error("Personal Gmail candidate version mismatch.");
  }
  const response = await worker.fetch(url, {
    body,
    headers: { "content-type": "application/json" },
    method: "POST",
    redirect: "manual",
    signal,
  });
  if (
    !response.ok ||
    response.headers.get("x-quieter-build") !== route.buildId
  ) {
    throw new Error("Personal Gmail candidate decision failed.");
  }
  const result = decisionResponse.safeParse(
    await response.json().catch(() => null)
  );
  if (!result.success || result.data.epoch !== route.epoch) {
    throw new Error("Personal Gmail candidate response is invalid.");
  }
  const current = await getPersonalGmailRoute(mailboxId);
  if (
    current.kind !== "candidate" ||
    current.buildId !== route.buildId ||
    current.epoch !== route.epoch
  ) {
    throw new Error("Personal Gmail ownership changed.");
  }
  return result.data;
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
