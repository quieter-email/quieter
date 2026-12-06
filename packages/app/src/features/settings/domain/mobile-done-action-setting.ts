"use client";

import { useSyncExternalStore } from "react";

import { createLocalChoicePreference } from "./local-choice-preference";

const mobileTouchQuery = "(width < 64rem) and (pointer: coarse)";

const subscribeToMobileTouch = (onChange: () => void) => {
  const query = window.matchMedia(mobileTouchQuery);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
};

export const MOBILE_DONE_ACTION_OPTIONS = [
  { label: "Swipe to Done", value: "swipe" },
  { label: "Done button", value: "button" },
] as const;

export const { set: setMobileDoneAction, useChoice: useMobileDoneAction } =
  createLocalChoicePreference({
    fallback: "swipe",
    key: "quieter:mobile-done-action",
    values: MOBILE_DONE_ACTION_OPTIONS.map((option) => option.value),
  });

export const useMobileDoneActionForViewport = () => {
  const action = useMobileDoneAction();
  const isMobileTouch = useSyncExternalStore(
    subscribeToMobileTouch,
    () => window.matchMedia(mobileTouchQuery).matches,
    () => false
  );
  return isMobileTouch ? action : undefined;
};
