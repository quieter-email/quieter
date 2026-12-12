"use client";

import { SenderAvatar } from "@quieter/ui/sender-avatar";
import type { ComponentProps } from "react";

import { useExternalImagesPreference } from "../features/settings/domain/external-images-setting";

const graphemes = new Intl.Segmenter();

export const getSenderInitials = (label: string) => {
  const words = label.trim().split(/\s+/u);
  const first = graphemes.segment(words[0] ?? "").containing(0)?.segment ?? "?";
  const last =
    words.length > 1
      ? graphemes.segment(words.at(-1) ?? "").containing(0)?.segment
      : "";
  return (first + (last ?? "")).toUpperCase();
};

export const MailSenderAvatar = (
  props: Omit<ComponentProps<typeof SenderAvatar>, "allowExternalImages">
) => {
  const { enabled } = useExternalImagesPreference();
  return <SenderAvatar {...props} allowExternalImages={enabled} />;
};
