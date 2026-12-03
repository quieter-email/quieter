"use client";

import { SenderAvatar } from "@quieter/ui/sender-avatar";
import type { ComponentProps } from "react";

import { useExternalImagesPreference } from "../features/settings/domain/external-images-setting";

export const MailSenderAvatar = (
  props: Omit<ComponentProps<typeof SenderAvatar>, "allowExternalImages">
) => {
  const { enabled } = useExternalImagesPreference();
  return <SenderAvatar {...props} allowExternalImages={enabled} />;
};
