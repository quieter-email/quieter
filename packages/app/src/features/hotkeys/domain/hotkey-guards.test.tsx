// @vitest-environment jsdom
import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { useHotkey } from "@tanstack/react-hotkeys";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vite-plus/test";

const fired: string[] = [];

const SingleKey = () => {
  useHotkey(
    "I",
    (event) => {
      if (claimAppShortcut(event)) {
        fired.push("single");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, ignoreInputs: true }
  );
  return null;
};

const GoSequence = () => {
  useHotkey(
    ["G", "I"],
    (event) => {
      if (claimAppShortcut(event)) {
        fired.push("sequence");
      }
    },
    { ...APP_SHORTCUT_EVENT_OPTIONS, ignoreInputs: true }
  );
  return null;
};

const press = (key: string) => {
  for (const type of ["keydown", "keyup"]) {
    document.body.dispatchEvent(
      new KeyboardEvent(type, {
        bubbles: true,
        cancelable: true,
        code: `Key${key}`,
        key: key.toLowerCase(),
      })
    );
  }
};

describe("app shortcut sequence guard", () => {
  beforeEach(() => {
    fired.length = 0;
  });

  it("keeps a sequence's final key away from a matching single-key shortcut registered first", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        <>
          <SingleKey />
          <GoSequence />
        </>
      );
    });

    press("G");
    press("I");
    press("I");

    expect(fired).toStrictEqual(["sequence", "single"]);
    root.unmount();
    host.remove();
  });
});
