import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { serverEnv } from "@quieter/env/server";
import { APICallError } from "ai";
import { z } from "zod";

import {
  getMailAiRequestBudget,
  providerUsageResponseSchema,
  runBilledAiRequest,
} from "./billing";
import type { AiUsageReport } from "./chat-usage";
import { AI_PROMPT_SECURITY_POLICY } from "./prompt-security";

export const MAIL_DECISION_MODEL = "liquid/d1.2-ultra";

const decisionResponseSchema = z.object({
  answers: z.record(
    z.string(),
    z.discriminatedUnion("type", [
      z.object({
        noul: z.number().min(0).max(1),
        type: z.literal("noul"),
      }),
      z.object({
        choice: z.string(),
        confidence: z.number().min(0).max(1),
        probabilities: z.record(z.string(), z.number().min(0).max(1)),
        type: z.literal("choice"),
      }),
    ])
  ),
  id: z.string().optional(),
  usage: z.object({
    cost: z.number().nonnegative(),
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
  }),
});

export const runMailDecisions = async ({
  signal,
  billing,
  onUsage,
  questions,
  state,
  timeoutMs,
}: {
  signal?: AbortSignal;
  billing: AiBillingContext;
  onUsage?: (usage: AiUsageReport) => void;
  questions: Record<
    string,
    {
      instructions: string;
    } & (
      | { criteria: { false: string; true: string }; type: "noul" }
      | { criteria: Record<string, string>; type: "choice" }
    )
  >;
  state: Record<string, unknown>;
  timeoutMs: number;
}) => {
  const apiKey = serverEnv.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("AI features are temporarily unavailable.");
  }
  signal?.throwIfAborted();
  const requestBudget = await getMailAiRequestBudget(
    MAIL_DECISION_MODEL,
    billing
  );
  const payload = await runBilledAiRequest({
    abortSignal: signal,
    billing,
    maximumCostUsd:
      requestBudget.maximumCostUsd * Object.keys(questions).length,
    run: async () => {
      const timeout = AbortSignal.timeout(timeoutMs);
      const response = await fetch(
        "https://openrouter.ai/api/alpha/decisions",
        {
          body: JSON.stringify({
            model: MAIL_DECISION_MODEL,
            provider: requestBudget.provider,
            questions: Object.fromEntries(
              Object.entries(questions).map(([id, question]) => [
                id,
                {
                  ...question,
                  instructions: `${AI_PROMPT_SECURITY_POLICY}\n\n${question.instructions}`,
                },
              ])
            ),
            state,
          }),
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://quieter.email",
            "X-Title": "quieter",
          },
          method: "POST",
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        }
      );
      if (!response.ok) {
        throw new APICallError({
          message: `Mail decision failed (${response.status}).`,
          requestBodyValues: {},
          responseHeaders: {
            "retry-after": response.headers.get("retry-after") ?? "",
          },
          statusCode: response.status,
          url: "https://openrouter.ai/api/alpha/decisions",
        });
      }
      const responseBody: unknown = await response.json();
      const usage = providerUsageResponseSchema.safeParse(responseBody).data;
      return {
        costUsd: usage?.usage?.cost,
        generationId: usage?.id,
        result: responseBody,
      };
    },
  });
  const parsed = decisionResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("The mail decision response was invalid.");
  }
  const result = parsed.data;
  onUsage?.({
    cacheWriteTokens: 0,
    cachedTokens: 0,
    completionTokens: result.usage.output_tokens,
    costUsd: result.usage.cost,
    promptTokens: result.usage.input_tokens,
  });
  return result.answers;
};
