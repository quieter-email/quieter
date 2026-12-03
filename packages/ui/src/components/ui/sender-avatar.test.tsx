// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, test, vi } from "vite-plus/test";

import { ColorModeProvider } from "./color-mode";
import { SenderAvatar } from "./sender-avatar";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: (query: string) =>
    Object.assign(new EventTarget(), {
      matches: false,
      media: query,
      onchange: null,
    }),
});

describe(SenderAvatar, () => {
  test.each(["light", "dark"] as const)(
    "loads only opted-in %s avatars",
    (theme) => {
      const container = document.createElement("div");
      const root = createRoot(container);
      const renderAvatar = (allowExternalImages: boolean) => {
        act(() => {
          root.render(
            <ColorModeProvider forcedTheme={theme}>
              <SenderAvatar
                allowExternalImages={allowExternalImages}
                avatarUrlDark="https://gravatar.com/avatar/address-hash"
                avatarUrlLight="https://img.logo.dev/example.com"
                fallbackLabel="E"
              />
            </ColorModeProvider>
          );
        });
      };
      try {
        renderAvatar(false);
        expect(container.querySelector("img")).toBeNull();
        expect(container.textContent).toBe("E");
        renderAvatar(true);
        expect(container.querySelector("img")?.getAttribute("src")).toBe(
          theme === "light"
            ? "https://img.logo.dev/example.com"
            : "https://gravatar.com/avatar/address-hash"
        );
        renderAvatar(false);
        expect(container.querySelector("img")).toBeNull();
        expect(container.textContent).toBe("E");
      } finally {
        act(() => {
          root.unmount();
        });
      }
    }
  );

  test("still renders a sanitized embedded avatar", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const avatarUrl =
      "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E";
    try {
      act(() => {
        root.render(
          <ColorModeProvider forcedTheme="light">
            <SenderAvatar avatarUrlLight={avatarUrl} fallbackLabel="E" />
          </ColorModeProvider>
        );
      });
      expect(container.querySelector("img")?.getAttribute("src")).toBe(
        avatarUrl
      );
    } finally {
      act(() => {
        root.unmount();
      });
    }
  });
});
