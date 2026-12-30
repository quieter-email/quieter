import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { wrapLanguageModel } from "ai";
import type { LanguageModelMiddleware } from "ai";
import { z } from "zod";

import { createAiBillingMiddleware } from "./billing";
import type { GenerationModel } from "./chat-models";
import {
  chatModelSchema,
  chatModels,
  memoryLearningModel,
  resolveModelFallbacks,
} from "./chat-models";
import { openRouterStreamMiddleware } from "./openrouter-stream";
import { getInferenceKey, privateProviderRouting } from "./provider-privacy";

type MaxPrice = { completion: number; prompt: number; request: number };

const memoryLearningMaxPrice: MaxPrice = {
  completion: 0.5,
  prompt: 0.1,
  request: 0,
};

const getMaximumCostUsd = (
  params: Parameters<
    NonNullable<LanguageModelMiddleware["wrapGenerate"]>
  >[0]["params"],
  maxPrice: MaxPrice
) => {
  // File tokens cannot be bounded by the serialized size. Quotes inside message
  // text are escaped, so only structured parts match.
  const hasFiles = /"type":"(?:file|image)/u.test(
    JSON.stringify(params.prompt)
  );
  // The serialized input includes the prompt, tools and output schema.
  const bytes = new TextEncoder().encode(JSON.stringify(params)).length;
  return hasFiles || params.maxOutputTokens === undefined
    ? undefined
    : ((bytes * 2 + 4096) * maxPrice.prompt +
        params.maxOutputTokens * maxPrice.completion) /
        1_000_000;
};

const catalogTokenPriceSchema = z
  .string()
  .trim()
  .min(1)
  .transform(Number)
  .pipe(z.number().nonnegative());
const catalogPricingSchema = z.object({
  completion: catalogTokenPriceSchema,
  prompt: catalogTokenPriceSchema,
});
const modelCatalogSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      pricing: z.unknown(),
    })
  ),
});

const TOKEN_RATES_CACHE_MS = 60 * 60_000;
let cachedTokenRates:
  | {
      expiresAt: number;
      rates: {
        model: (typeof chatModels)[number]["value"];
        tokenPairRate: number;
      }[];
    }
  | undefined;

export const getChatModelTokenRates = async () => {
  if (cachedTokenRates && cachedTokenRates.expiresAt > Date.now()) {
    return cachedTokenRates.rates;
  }
  const response = await fetch("https://openrouter.ai/api/v1/models", {
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error("Could not load chat model rates.");
  }
  const { data } = modelCatalogSchema.parse(await response.json());
  const prices = new Map(data.map(({ id, pricing }) => [id, pricing]));
  const rates = chatModels.flatMap(({ value }) => {
    const price = catalogPricingSchema.safeParse(prices.get(value)).data;
    return price === undefined
      ? []
      : [{ model: value, tokenPairRate: price.prompt + price.completion }];
  });
  cachedTokenRates = { expiresAt: Date.now() + TOKEN_RATES_CACHE_MS, rates };
  return rates;
};

const openRouterUsageMetadataSchema = z.looseObject({
  openrouter: z.looseObject({
    usage: z.looseObject({ cost: z.number() }),
  }),
});

/**
 * Reads the OpenRouter usage accounting payload enabled through the model's
 * `usage.include` setting. The cost field is what Polar billing relies on.
 */
export const readChatUsageCostUsd = (
  providerMetadata: unknown
): number | undefined =>
  openRouterUsageMetadataSchema.safeParse(providerMetadata).data?.openrouter
    ?.usage?.cost;

export const createChatModel = (
  model: GenerationModel,
  options: {
    billing: AiBillingContext;
    onProviderStart?: () => void;
    allowFallbacks?: boolean;
    prioritizeLatency?: boolean;
    providers?: string[];
  }
) => {
  const automaticMemory = model === "automaticMemory";
  const parsedModel = automaticMemory
    ? memoryLearningModel
    : chatModelSchema.parse(model);
  const strict =
    options.billing.kind === "team" && options.billing.strictAiPrivacy === true;
  // These releases require Anthropic's abuse monitoring and are outside the ZDR catalog.
  const coveredModel =
    !strict &&
    (parsedModel === "anthropic/claude-opus-5.6" ||
      parsedModel === "anthropic/claude-fable-5.2");
  const fallbacks =
    options.allowFallbacks === false || automaticMemory || coveredModel
      ? []
      : resolveModelFallbacks(parsedModel);
  const maxPrice = automaticMemory ? memoryLearningMaxPrice : undefined;
  const providerRouting = {
    ...(options.prioritizeLatency === true ? { sort: "latency" } : {}),
    ...(options.providers ? { only: options.providers } : {}),
    ...(maxPrice === undefined ? {} : { max_price: maxPrice }),
    ...(automaticMemory ? { only: ["azure"] } : {}),
    ...(coveredModel
      ? { allow_fallbacks: false, data_collection: "deny", only: ["anthropic"] }
      : privateProviderRouting),
  };
  const provider = createOpenRouter({
    apiKey: getInferenceKey(options.billing),
    appName: "quieter",
    appUrl: "https://quieter.email",
  });
  return wrapLanguageModel({
    middleware: [
      openRouterStreamMiddleware,
      {
        specificationVersion: "v4",
        // oxlint-disable-next-line eslint/require-await -- The SDK requires a promise-returning transform without I/O.
        transformParams: async ({ params }) =>
          params.responseFormat?.type === "json" &&
          params.responseFormat.schema !== undefined
            ? {
                ...params,
                providerOptions: {
                  ...params.providerOptions,
                  openrouter: {
                    ...params.providerOptions?.openrouter,
                    provider: {
                      ...providerRouting,
                      require_parameters: true,
                    },
                  },
                },
              }
            : params,
      },
      createAiBillingMiddleware(
        options.billing,
        readChatUsageCostUsd,
        options.onProviderStart,
        maxPrice === undefined
          ? undefined
          : (params) => getMaximumCostUsd(params, maxPrice)
      ),
    ],
    model: provider.chat(parsedModel, {
      extraBody: {
        ...(fallbacks.length > 0 ? { models: fallbacks } : {}),
        provider: providerRouting,
      },
      usage: { include: true },
    }),
  });
};
