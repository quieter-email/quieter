import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { APICallError } from "ai";
import { z } from "zod";

import { providerUsageResponseSchema, runBilledAiRequest } from "./billing";
import { getInferenceKey, privateProviderRouting } from "./provider-privacy";
import { OPENROUTER_TRANSCRIPTION_MODEL } from "./transcription-format";
import type { OpenRouterAudioFormat } from "./transcription-format";

const OPENROUTER_TRANSCRIPTION_TIMEOUT_MS = 60_000;
/** Recordings are at most a minute long, which costs well below this. */
const MAXIMUM_TRANSCRIPTION_COST_USD = 0.05;

export type OpenRouterTranscriptionUsage = {
  completionTokens: number;
  cost: number | undefined;
  durationSeconds: number | undefined;
  promptTokens: number;
};

const getTranscriptionRequestError = (status: number) => {
  if (status === 400 || status === 422) {
    return "We could not transcribe that recording. Try speaking more clearly or recording again.";
  }

  if (status === 413) {
    return "Transcription recordings must be 60 seconds or shorter.";
  }

  if (status === 429) {
    return "Transcription is busy right now. Try again in a moment.";
  }

  return "Transcription is temporarily unavailable. Try again in a moment.";
};

const openRouterTranscriptionResponseSchema = z.object({
  id: z.string().optional(),
  text: z.string(),
  usage: z
    .object({
      cost: z.number().optional(),
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      seconds: z.number().optional(),
      total_tokens: z.number().optional(),
    })
    .optional(),
});

const isTranscriptionTimeoutError = (error: unknown) =>
  (error instanceof DOMException &&
    (error.name === "AbortError" || error.name === "TimeoutError")) ||
  (error instanceof Error && /timed?\s*out|timeout/iu.test(error.message));

/**
 * Transcribes audio through OpenRouter's transcription endpoint and returns
 * the text plus usage for billing.
 */
export const generateOpenRouterTranscription = async (input: {
  billing: AiBillingContext;
  audioBase64: string;
  format: OpenRouterAudioFormat;
  signal?: AbortSignal;
}): Promise<{ text: string; usage: OpenRouterTranscriptionUsage }> => {
  const apiKey = getInferenceKey(input.billing);

  input.signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(OPENROUTER_TRANSCRIPTION_TIMEOUT_MS);
  const signal = input.signal
    ? AbortSignal.any([input.signal, timeout])
    : timeout;
  try {
    const payload = await runBilledAiRequest({
      abortSignal: signal,
      billing: input.billing,
      isMaximumEstimated: true,
      maximumCostUsd: MAXIMUM_TRANSCRIPTION_COST_USD,
      run: async () => {
        // The browser transport may send a data URL; only the payload after the
        // comma is valid base64 audio data.
        const { audioBase64 } = input;
        const response = await fetch(
          "https://openrouter.ai/api/v1/audio/transcriptions",
          {
            body: JSON.stringify({
              input_audio: {
                data: audioBase64.includes(",")
                  ? audioBase64.slice(audioBase64.indexOf(",") + 1)
                  : audioBase64,
                format: input.format,
              },
              model: OPENROUTER_TRANSCRIPTION_MODEL,
              provider: privateProviderRouting,
            }),
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              "HTTP-Referer": "https://quieter.email",
              "X-Title": "quieter",
            },
            method: "POST",
            signal,
          }
        );

        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          throw new APICallError({
            message: getTranscriptionRequestError(response.status),
            requestBodyValues: {},
            responseBody: detail,
            statusCode: response.status,
            url: "https://openrouter.ai/api/v1/audio/transcriptions",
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
    const result = openRouterTranscriptionResponseSchema.parse(payload);
    return {
      text: result.text,
      usage: {
        completionTokens: result.usage?.output_tokens ?? 0,
        cost: result.usage?.cost,
        durationSeconds: result.usage?.seconds,
        promptTokens: result.usage?.input_tokens ?? 0,
      },
    };
  } catch (error: unknown) {
    input.signal?.throwIfAborted();
    if (isTranscriptionTimeoutError(error)) {
      throw new Error("Transcription took too long. Try a shorter recording.", {
        cause: error,
      });
    }

    throw error;
  }
};
