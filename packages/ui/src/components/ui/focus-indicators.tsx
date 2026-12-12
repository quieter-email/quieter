"use client";

import { useEffect } from "react";

// Text inputs match :focus-visible even on click. Track the interaction before
// focus moves, including when a menu or dialog restores focus through a portal.
export const FocusIndicators = () => {
  useEffect(() => {
    const { dataset } = document.documentElement;
    dataset.focusModality = "auto";
    const pointerDown = () => {
      dataset.focusModality = "pointer";
    };
    const keyDown = (event: KeyboardEvent) => {
      if (
        dataset.focusModality === "keyboard" ||
        event.isComposing ||
        ["Alt", "Control", "Meta", "Shift"].includes(event.key)
      ) {
        return;
      }

      // Typing in a clicked field shouldn't suddenly outline it.
      if (
        event.target instanceof HTMLElement &&
        event.target.matches("input, textarea, [contenteditable=true]") &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key.length === 1 || ["Backspace", "Delete"].includes(event.key))
      ) {
        return;
      }
      dataset.focusModality = "keyboard";
    };

    document.addEventListener("pointerdown", pointerDown, true);
    document.addEventListener("keydown", keyDown, true);
    return () => {
      document.removeEventListener("pointerdown", pointerDown, true);
      document.removeEventListener("keydown", keyDown, true);
      delete dataset.focusModality;
    };
  }, []);
  return null;
};
