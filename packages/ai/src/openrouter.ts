import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { AiBillingContext } from "@quieter/billing/ai-reservation";
import { reportError } from "@quieter/observability";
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
import {
  getInferenceKey,
  getProviderAttribution,
  privateProviderRouting,
} from "./provider-privacy";

type MaxPrice = { completion: number; prompt: number; request: number };

const memoryLearningMaxPrice: MaxPrice = {
  completion: 0.5,
  prompt: 0.1,
  request: 0,
};

const filePartSchema = z.looseObject({
  mediaType: z.string(),
  type: z.string().regex(/^(?:file|image)/u),
});
/** Roughly what a long document costs. A larger file only raises the bill. */
const TOKENS_PER_FILE = 100_000;

/** The most a request can cost at these prices, or unknown without an output limit. */
export const getMaximumCostUsd = (
  params: Parameters<
    NonNullable<LanguageModelMiddleware["wrapGenerate"]>
  >[0]["params"],
  prices: MaxPrice[]
): number | undefined => {
  if (params.maxOutputTokens === undefined || prices.length === 0) {
    return undefined;
  }
  let files = 0;
  // The serialized input includes the prompt, tools and output schema. A token
  // is at least one byte of it.
  const text = JSON.stringify(params, (_key, value: unknown) => {
    if (filePartSchema.safeParse(value).success) {
      files += 1;
      return null;
    }
    return value;
  });
  const inputTokens =
    new TextEncoder().encode(text).length + 4096 + files * TOKENS_PER_FILE;
  return (
    (inputTokens * Math.max(...prices.map(({ prompt }) => prompt)) +
      params.maxOutputTokens *
        Math.max(...prices.map(({ completion }) => completion))) /
    1_000_000
  );
};

const catalogTokenPriceSchema = z
  .string()
  .trim()
  .min(1)
  .transform(Number)
  .pipe(z.number().nonnegative());
const catalogRatesSchema = z.object({
  completion: catalogTokenPriceSchema,
  input_cache_write: catalogTokenPriceSchema.optional(),
  prompt: catalogTokenPriceSchema,
});
const catalogPricingSchema = catalogRatesSchema.extend({
  // Some models cost more once a prompt gets long.
  overrides: z.array(catalogRatesSchema).optional(),
});
const modelCatalogSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      pricing: z.unknown(),
    })
  ),
});

const CATALOG_CACHE_MS = 60 * 60_000;
type ModelPrice = {
  /** Per million tokens, at the highest rate that can apply. */
  maximum: MaxPrice;
  tokenPairRate: number;
};
let cachedPrices:
  | { expiresAt: number; prices: Map<string, ModelPrice> }
  | undefined;

const getModelPrices = async () => {
  if (cachedPrices !== undefined && cachedPrices.expiresAt > Date.now()) {
    return cachedPrices.prices;
  }
  const response = await fetch("https://openrouter.ai/api/v1/models", {
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    throw new Error("Could not load chat model rates.");
  }
  const { data } = modelCatalogSchema.parse(await response.json());
  const prices = new Map<string, ModelPrice>();
  for (const { id, pricing } of data) {
    const price = catalogPricingSchema.safeParse(pricing).data;
    if (price !== undefined) {
      const rates = [price, ...(price.overrides ?? [])];
      prices.set(id, {
        maximum: {
          completion:
            Math.max(...rates.map(({ completion }) => completion)) * 1_000_000,
          prompt:
            Math.max(
              ...rates.map(({ input_cache_write, prompt }) =>
                Math.max(prompt, input_cache_write ?? 0)
              )
            ) * 1_000_000,
          request: 0,
        },
        tokenPairRate: price.prompt + price.completion,
      });
    }
  }
  cachedPrices = { expiresAt: Date.now() + CATALOG_CACHE_MS, prices };
  return prices;
};

export const getChatModelTokenRates = async () => {
  const prices = await getModelPrices();
  return chatModels.flatMap(({ value }) => {
    const price = prices.get(value);
    return price === undefined
      ? []
      : [{ model: value, tokenPairRate: price.tokenPairRate }];
  });
};

/** Prices of every model that may answer, or none when one is unknown. */
const getMaximumPrices = async (models: string[]) => {
  try {
    const prices = await getModelPrices();
    const known = models.flatMap((model) => prices.get(model)?.maximum ?? []);
    return known.length === models.length ? known : [];
  } catch (error) {
    // The request then holds a flat amount instead.
    const stale = cachedPrices?.prices;
    reportError(error, { operation: "ai:load-model-prices" });
    return models.flatMap((model) => stale?.get(model)?.maximum ?? []);
  }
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
  const attribution = getProviderAttribution();
  const provider = createOpenRouter({
    apiKey: getInferenceKey(options.billing),
    appName: attribution["X-Title"],
    appUrl: attribution["HTTP-Referer"],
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
        async (params) =>
          getMaximumCostUsd(
            params,
            maxPrice === undefined
              ? await getMaximumPrices([parsedModel, ...fallbacks])
              : [maxPrice]
          )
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
