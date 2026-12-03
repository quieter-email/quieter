// @vitest-environment jsdom
import type { MailboxLabel } from "@quieter/mail/mailbox-organization";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, test, vi } from "vite-plus/test";

import {
  computeEffectiveHiddenLabelIds,
  MAX_VISIBLE_SIDEBAR_LABELS,
  updateSidebarLabelVisibility,
  useSidebarLabelVisibility,
} from "./sidebar-label-visibility";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

describe("Gmail sidebar visibility", () => {
  test("keeps older mailbox preferences when promoting the next Gmail label", () => {
    const labels = Array.from(
      { length: MAX_VISIBLE_SIDEBAR_LABELS + 2 },
      (_, position): MailboxLabel => ({
        autoLabel: null,
        color: null,
        description: null,
        id: `label-${position}`,
        inclusionCriteria: null,
        name: `Label ${position}`,
        position,
        provider: "gmail",
        type: "user",
        visible: true,
      })
    );
    const firstOverflow = `label-${MAX_VISIBLE_SIDEBAR_LABELS}`;
    const last = `label-${MAX_VISIBLE_SIDEBAR_LABELS + 1}`;
    const Sidebar = () => {
      const preferences = useSidebarLabelVisibility();
      const hidden = computeEffectiveHiddenLabelIds(
        "gmail",
        labels,
        preferences.get("current")
      );
      return (
        <ul>
          {labels
            .filter(({ id }) => !hidden.has(id))
            .map(({ id }) => (
              <li data-label={id} key={id}>
                {id}
              </li>
            ))}
        </ul>
      );
    };

    window.localStorage.setItem(
      "quieter:sidebar-label-visibility",
      JSON.stringify({ current: ["label-0"], other: ["label-1"] })
    );
    const node = document.createElement("div");
    const root = createRoot(node);
    try {
      act(() => {
        root.render(<Sidebar />);
      });
      expect(node.querySelector('[data-label="label-0"]')).toBeNull();
      expect(node.querySelector('[data-label="label-1"]')).toBeTruthy();
      expect(
        node.querySelector(`[data-label="${firstOverflow}"]`)
      ).toBeTruthy();
      expect(node.querySelector(`[data-label="${last}"]`)).toBeNull();

      act(() => {
        updateSidebarLabelVisibility("current", "label-1", "hide");
      });
      expect(node.querySelector('[data-label="label-1"]')).toBeNull();
      expect(node.querySelector(`[data-label="${last}"]`)).toBeTruthy();
    } finally {
      act(() => {
        root.unmount();
      });
      window.localStorage.clear();
    }
  });
});
