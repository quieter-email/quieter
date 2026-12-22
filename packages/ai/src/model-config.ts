import { serverEnv } from "@quieter/env/server";
import { z } from "zod";

import {
  chatModelSchema,
  chatModels,
  defaultBackgroundModel,
  defaultChatModel,
  retiredChatModelSchema,
} from "./chat-models";
import type { ChatModel } from "./chat-models";

/**
 * Unset and retired model ids use the default. Unknown ids surface as
 * configuration errors.
 */
export const resolveConfiguredModel = (
  value: string | undefined,
  fallback: ChatModel
): ChatModel => {
  if (
    value === undefined ||
    value === "" ||
    retiredChatModelSchema.safeParse(value).success
  ) {
    return fallback;
  }
  const parsed = chatModelSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid model configuration: ${value}`);
  }
  return parsed.data;
};

/**
 * Interactive choices use the picker catalog. Auto follows QuieterChatModel,
 * with older identifiers resolved to the corresponding picker choice.
 * Server-only: clients must not import this module.
 */
export const resolveChatModel = (selection?: ChatModel): ChatModel => {
  const configured =
    selection ??
    resolveConfiguredModel(serverEnv.QUIETER_CHAT_MODEL, defaultChatModel);
  const family = chatModels.find(
    ({ value, versions }) =>
      value === configured || versions.some((version) => version === configured)
  );
  if (family === undefined) {
    throw new Error("The selected model family is unavailable.");
  }
  return family.value;
};

/**
 * The shared background model. Automatic memory consolidation uses its own
 * priced route. Configure the shared model through QuieterBackgroundModel.
 * Server-only: clients never send a model and must not import this module.
 */
export const resolveBackgroundModel = (): ChatModel =>
  resolveConfiguredModel(
    serverEnv.QUIETER_BACKGROUND_MODEL,
    defaultBackgroundModel
  );

const strictEndpoint = z.object({
  model_id: chatModelSchema,
  safety_retention: z.literal(false),
  status: z.literal(0),
  supported_parameters: z.array(z.string()),
  tag: z.string().min(1),
});

let strictCatalog:
  | { expiresAt: number; providers: Map<ChatModel, string[]> }
  | undefined;

export const resolveChatRoute = async (
  strictAiPrivacy: boolean,
  selection?: ChatModel
): Promise<{
  availableModels: ChatModel[];
  model: ChatModel;
  providers?: string[];
}> => {
  const preferred = resolveChatModel(selection);
  if (!strictAiPrivacy) {
    return {
      availableModels: chatModels.map(({ value }) => value),
      model: preferred,
    };
  }

  if (strictCatalog === undefined || strictCatalog.expiresAt <= Date.now()) {
    const response = await fetch("https://openrouter.ai/api/v1/endpoints/zdr", {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error("Could not verify model privacy.");
    }
    const { data } = z
      .object({ data: z.array(z.looseObject({ model_id: z.string() })) })
      .parse(await response.json());
    const providers = new Map<ChatModel, string[]>();
    for (const endpoint of data) {
      if (!chatModels.some(({ value }) => value === endpoint.model_id)) {
        continue;
      }
      const match = strictEndpoint.safeParse(endpoint);
      if (match.success && match.data.supported_parameters.includes("tools")) {
        const { model_id: model, tag } = match.data;
        providers.set(model, [...(providers.get(model) ?? []), tag]);
      }
    }
    if (providers.size === 0) {
      throw new Error("No models meet your privacy settings.");
    }
    strictCatalog = { expiresAt: Date.now() + 300_000, providers };
  }

  const { providers } = strictCatalog;
  const availableModels = chatModels.flatMap(({ value }) =>
    providers.has(value) ? [value] : []
  );
  const model = [
    preferred,
    resolveChatModel(),
    "openai/gpt-6-luna" as const,
    ...availableModels,
  ].find((candidate) => providers.has(candidate));
  const eligible = model && providers.get(model);
  if (!model || !eligible) {
    throw new Error("No models meet your privacy settings.");
  }
  return { availableModels, model, providers: eligible };
};
