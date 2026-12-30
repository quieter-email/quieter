import {
  releaseAiCreditUsage,
  recordAiCreditProviderGeneration,
  reserveAiCreditUsage,
  settleAiCreditUsage,
} from "@quieter/billing/ai-reservation";
import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { reportError } from "@quieter/observability";
import { APICallError } from "ai";
import type { LanguageModelMiddleware } from "ai";
import { z } from "zod";

import type { MAIL_MODEL, VERIFICATION_CODE_MODEL } from "./mail-models";
import { aiProviderAdmission } from "./provider-admission";
import { privateProviderRouting } from "./provider-privacy";

export const providerUsageResponseSchema = z.object({
  id: z.string().optional(),
  usage: z.object({ cost: z.number().nonnegative().optional() }).optional(),
});

const mailRequestBudget = {
  contextLength: 65_536,
  maximumCostUsd: (65_536 * 0.042) / 1_000_000,
  provider: {
    max_price: { completion: 0, prompt: 0.042, request: 0 },
    only: ["liquid"],
    ...privateProviderRouting,
  },
} as const;

const mailContextVerifiedUntil = new Map<string, number>();
const mailEndpointsSchema = z.object({
  data: z.object({
    endpoints: z.array(
      z.object({ context_length: z.number().int().positive(), tag: z.string() })
    ),
  }),
});

export const getMailAiRequestBudget = async (
  billing: AiBillingContext,
  model: typeof MAIL_MODEL | typeof VERIFICATION_CODE_MODEL
) => {
  if (
    billing.kind === "team" &&
    billing.account !== null &&
    (mailContextVerifiedUntil.get(model) ?? 0) <= Date.now()
  ) {
    const response = await fetch(
      `https://openrouter.ai/api/v1/models/${model}/endpoints`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!response.ok) {
      throw new Error("The mail AI spending ceiling could not be verified.");
    }
    const { data } = mailEndpointsSchema.parse(await response.json());
    const endpoints = data.endpoints.filter(({ tag }) =>
      mailRequestBudget.provider.only.some(
        (provider) => tag === provider || tag.startsWith(`${provider}/`)
      )
    );
    if (
      endpoints.length === 0 ||
      endpoints.some(
        ({ context_length }) => context_length > mailRequestBudget.contextLength
      )
    ) {
      throw new Error("The mail AI spending ceiling has changed.");
    }
    mailContextVerifiedUntil.set(model, Date.now() + 300_000);
  }
  return { ...mailRequestBudget, model };
};

export type AiRequestStageMeasurement = {
  calls: number;
  ms: number;
  state: "returned" | "failed";
};
export type AiRequestDiagnostics = {
  stages: Partial<
    Record<
      "admission" | "provider" | "generation" | "settlement" | "release",
      AiRequestStageMeasurement
    >
  >;
};

export const runBilledAiRequest = async <Result>(input: {
  abortSignal?: AbortSignal;
  billing: AiBillingContext;
  maximumCostUsd?: number;
  /** The maximum follows from list prices, so passing it only gets reported. */
  isMaximumEstimated?: boolean;
  onDiagnostics?: (diagnostics: AiRequestDiagnostics) => void;
  onProviderStart?: () => void;
  run: () => Promise<{
    costUsd: number | undefined;
    generationId?: string;
    result: Result;
  }>;
}): Promise<Result> => {
  const diagnostics: AiRequestDiagnostics = { stages: {} };
  let activeStage: {
    name: keyof AiRequestDiagnostics["stages"];
    startedAt: number;
  } | null = null;
  const recordStage = (
    next: keyof AiRequestDiagnostics["stages"] | null,
    failed = false
  ) => {
    if (input.onDiagnostics === undefined) {
      return;
    }
    if (activeStage !== null) {
      const previous = diagnostics.stages[activeStage.name];
      diagnostics.stages[activeStage.name] = {
        calls: (previous?.calls ?? 0) + 1,
        ms: (previous?.ms ?? 0) + performance.now() - activeStage.startedAt,
        state: failed || previous?.state === "failed" ? "failed" : "returned",
      };
    }
    activeStage =
      next === null ? null : { name: next, startedAt: performance.now() };
  };
  try {
    recordStage("admission");
    input.abortSignal?.throwIfAborted();
    const providerAdmission = aiProviderAdmission();
    if (providerAdmission !== undefined) {
      await providerAdmission.reserve();
      input.abortSignal?.throwIfAborted();
    }
    const reservationId = await reserveAiCreditUsage(
      input.billing,
      input.maximumCostUsd
    );
    recordStage(null);
    if (input.abortSignal?.aborted === true) {
      recordStage("release");
      await releaseAiCreditUsage(reservationId);
      recordStage(null);
      input.abortSignal.throwIfAborted();
    }
    try {
      recordStage("provider");
      input.onProviderStart?.();
      const { costUsd, generationId, result } = await input.run();
      recordStage("generation");
      await recordAiCreditProviderGeneration({ generationId, reservationId });
      recordStage(null);
      if (costUsd === undefined) {
        throw new Error("The AI provider did not report a generation cost.");
      }
      recordStage("settlement");
      await settleAiCreditUsage({
        billing: input.billing,
        costUsd,
        reservationId,
      });
      recordStage(null);
      if (
        input.maximumCostUsd !== undefined &&
        costUsd > input.maximumCostUsd
      ) {
        const error = new Error(
          "The AI provider exceeded its spending ceiling."
        );
        reportError(error, {
          actualCostUsd: costUsd,
          maximumCostUsd: input.maximumCostUsd,
          operation: "ai:spending-ceiling",
        });
        if (input.isMaximumEstimated !== true) {
          throw error;
        }
      }
      return result;
    } catch (error) {
      recordStage(null, true);
      if (
        APICallError.isInstance(error) &&
        [400, 401, 402, 403, 404, 413, 422, 429].includes(error.statusCode ?? 0)
      ) {
        recordStage("release");
        await releaseAiCreditUsage(reservationId);
        recordStage(null);
      }
      if (
        providerAdmission !== undefined &&
        APICallError.isInstance(error) &&
        error.statusCode === 429
      ) {
        const retryAfter = error.responseHeaders?.["retry-after"];
        const delay = retryAfter ? Number(retryAfter) : Number.NaN;
        const date =
          retryAfter === undefined ? Number.NaN : Date.parse(retryAfter);
        await providerAdmission.observeRateLimit(
          Number.isFinite(delay)
            ? delay * 1000
            : Math.max(0, Number.isFinite(date) ? date - Date.now() : 30_000)
        );
      }
      throw error;
    }
  } finally {
    recordStage(null, true);
    try {
      input.onDiagnostics?.(diagnostics);
    } catch {
      // Ignore diagnostic observer failures.
    }
  }
};

export const createAiBillingMiddleware = (
  billing: AiBillingContext,
  readCost: (metadata: unknown) => number | undefined,
  onProviderStart?: () => void,
  getMaximumCostUsd?: (
    params: Parameters<
      NonNullable<LanguageModelMiddleware["wrapGenerate"]>
    >[0]["params"]
  ) => Promise<number | undefined>
): LanguageModelMiddleware => ({
  specificationVersion: "v4",
  wrapGenerate: async ({ doGenerate, params }) =>
    await runBilledAiRequest({
      abortSignal: params.abortSignal,
      billing,
      isMaximumEstimated: true,
      maximumCostUsd: await getMaximumCostUsd?.(params),
      onProviderStart,
      run: async () => {
        const result = await doGenerate();
        return {
          costUsd: readCost(result.providerMetadata),
          generationId: result.response?.id,
          result,
        };
      },
    }),
  wrapStream: async ({ doStream, params }) => {
    params.abortSignal?.throwIfAborted();
    const reservationId = await reserveAiCreditUsage(
      billing,
      await getMaximumCostUsd?.(params)
    );
    if (params.abortSignal?.aborted === true) {
      await releaseAiCreditUsage(reservationId);
      params.abortSignal.throwIfAborted();
    }
    try {
      onProviderStart?.();
      const result = await doStream();
      let providerStarted = false;
      let generationRecorded = false;
      return {
        ...result,
        stream: result.stream.pipeThrough(
          new TransformStream({
            async transform(part, controller) {
              if (part.type === "error" && !providerStarted) {
                const code = APICallError.isInstance(part.error)
                  ? part.error.statusCode
                  : z.object({ code: z.number() }).safeParse(part.error).data
                      ?.code;
                if (
                  [400, 401, 402, 403, 404, 413, 422, 429].includes(code ?? 0)
                ) {
                  await releaseAiCreditUsage(reservationId);
                }
              }
              if (
                !["stream-start", "response-metadata", "raw", "error"].includes(
                  part.type
                )
              ) {
                providerStarted = true;
              }
              if (
                part.type === "response-metadata" &&
                part.id &&
                !generationRecorded
              ) {
                await recordAiCreditProviderGeneration({
                  generationId: part.id,
                  reservationId,
                });
                generationRecorded = true;
              }
              if (part.type === "finish") {
                const costUsd = readCost(part.providerMetadata);
                if (costUsd === undefined) {
                  throw new Error(
                    "The AI provider did not report a generation cost."
                  );
                }
                await settleAiCreditUsage({ billing, costUsd, reservationId });
              }
              controller.enqueue(part);
            },
          })
        ),
      };
    } catch (error) {
      if (
        APICallError.isInstance(error) &&
        [400, 401, 402, 403, 404, 413, 422, 429].includes(error.statusCode ?? 0)
      ) {
        await releaseAiCreditUsage(reservationId);
      }
      throw error;
    }
  },
});
