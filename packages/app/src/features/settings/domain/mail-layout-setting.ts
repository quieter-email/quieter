"use client";

import { createLocalChoicePreference } from "./local-choice-preference";

export const MAIL_LAYOUT_OPTIONS = [
  { label: "Split view", value: "two-panels" },
  { label: "Full view", value: "one-panel" },
] as const;

export type MailLayout = (typeof MAIL_LAYOUT_OPTIONS)[number]["value"];

export const { set: setMailLayout, useChoice: useMailLayout } =
  createLocalChoicePreference({
    fallback: "two-panels",
    key: "quieter:mail-layout",
    values: MAIL_LAYOUT_OPTIONS.map((option) => option.value),
  });

export const { set: setInboxContents, useChoice: useInboxContents } =
  createLocalChoicePreference({
    fallback: "inbox",
    key: "quieter:inbox-contents",
    values: ["inbox", "inbox-and-sent"],
  });
