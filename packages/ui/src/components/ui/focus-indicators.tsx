"use client";

import { useEffect } from "react";

// Text inputs match :focus-visible even on click. Track the interaction before
// focus moves, including when a menu or dialog restores focus through a portal.
export const FocusIndicators = () => {
  useEffect(() => {
    const { dataset } = document.documentElement;
    dataset.focusModality = "auto";
    let editing = false;
    const pointerDown = () => {
      editing = false;
      dataset.focusModality = "pointer";
    };
    const focusIn = () => {
      // An editor can hand an arrow key to a menu or another control.
      if (editing) {
        editing = false;
        dataset.focusModality = "keyboard";
      }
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
        (event.target.matches(
          "input:not([type=checkbox],[type=radio],[type=range]), textarea"
        ) ||
          event.target.isContentEditable) &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key.length === 1 ||
          event.key.startsWith("Arrow") ||
          ["Backspace", "Delete", "Home", "End"].includes(event.key) ||
          (event.key === "Enter" &&
            (event.target instanceof HTMLTextAreaElement ||
              event.target.isContentEditable)))
      ) {
        editing = true;
        return;
      }
      editing = false;
      dataset.focusModality = "keyboard";
    };

    document.addEventListener("pointerdown", pointerDown, true);
    document.addEventListener("focusin", focusIn, true);
    document.addEventListener("keydown", keyDown, true);
    return () => {
      document.removeEventListener("pointerdown", pointerDown, true);
      document.removeEventListener("focusin", focusIn, true);
      document.removeEventListener("keydown", keyDown, true);
      delete dataset.focusModality;
    };
  }, []);
  return null;
};
