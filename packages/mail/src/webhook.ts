const webhookUrls = {
  discord:
    /^https:\/\/discord\.com\/api\/(?:v(?:9|10)\/)?webhooks\/[1-9]\d{0,19}\/[\w-]+$/u,
  slack:
    /^https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[\w-]+$/u,
};

export const detectMailWebhookProvider = (
  url: string
): "slack" | "discord" | null => {
  if (url.length > 512) {
    return null;
  }
  if (webhookUrls.slack.test(url)) {
    return "slack";
  }
  return webhookUrls.discord.test(url) ? "discord" : null;
};
