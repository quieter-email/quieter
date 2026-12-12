"use client";

import type { PillChrome } from "@quieter/ui/pill";

import { createLocalChoicePreference } from "./local-choice-preference";

export const LABEL_STYLE_OPTIONS = [
  { label: "Dot", value: "dot" },
  { label: "Outline", value: "outline" },
  { label: "Filled", value: "soft" },
] as const satisfies readonly { label: string; value: PillChrome }[];

export type LabelStyle = (typeof LABEL_STYLE_OPTIONS)[number]["value"];

export const { set: setLabelStyle, useChoice: useLabelStyle } =
  createLocalChoicePreference({
    fallback: "dot",
    key: "quieter:label-style",
    values: LABEL_STYLE_OPTIONS.map((option) => option.value),
  });
