"use client";

import type { ComponentProps } from "react";

import { useExternalImagesPreference } from "../features/settings/domain/external-images-setting";
import { ProfileAvatar } from "./profile-avatar";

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
  props: Omit<ComponentProps<typeof ProfileAvatar>, "allowExternalImages">
) => {
  const { enabled } = useExternalImagesPreference();
  return <ProfileAvatar {...props} allowExternalImages={enabled} />;
};
