import { clientEnv } from "@quieter/app/env";
import type { MessageListItem } from "@quieter/app/lib/mail";

/** Sender logos for sample mail, resolved the same way as synced mail. */
export const getDemoSenderAvatarUrls = (
  from: string
): MessageListItem["senderAvatarUrls"] => {
  const domain = /@(?<domain>[a-z0-9-]+(?:\.[a-z0-9-]+)+)/iu
    .exec(from)
    ?.groups?.domain?.toLowerCase();
  const token = clientEnv.VITE_LOGO_DEV_PUBLISHABLE_KEY;
  if (!domain || !token) {
    return undefined;
  }
  return {
    dark: `https://img.logo.dev/${encodeURIComponent(domain)}?token=${token}&size=64&theme=dark&format=webp&fallback=404`,
    light: `https://img.logo.dev/${encodeURIComponent(domain)}?token=${token}&size=64&theme=light&format=webp&fallback=404`,
  };
};

export const createDemoMessage = (
  id: string,
  fields: Omit<
    MessageListItem,
    "id" | "threadId" | "messageHeaderId" | "internalDate"
  > & { threadId?: string }
): MessageListItem => ({
  ...fields,
  id,
  internalDate: fields.date ?? new Date().toISOString(),
  messageHeaderId: `<${id}@demo.quieter.local>`,
  senderAvatarUrls:
    fields.senderAvatarUrls ?? getDemoSenderAvatarUrls(fields.from ?? ""),
  threadId: fields.threadId ?? id,
});
