import { stringifySearch } from "@quieter/app/lib/stringify-search";
import {
  isWorkspaceStart,
  settingsLocationSchema,
  workspaceSearchSchema,
} from "@quieter/app/route-search";
import type { SettingsLocation } from "@quieter/app/route-search";
import { defaultParseSearch } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { closeSettings, openSettings } from "./settings-location";
import { settingsParent } from "./settings-parent";

const readUrl = (url: string) =>
  workspaceSearchSchema.parse(defaultParseSearch(url));

const parent = (location: Partial<SettingsLocation>) =>
  settingsParent(settingsLocationSchema.parse(location));

describe("settings location", () => {
  it.each<Partial<SettingsLocation>>([
    { menu: true },
    { menu: true, organizationId: "team" },
    { tab: "billing" },
    { mailboxId: "a&b=c?d", organizationId: "team", tab: "mailboxes" },
    {
      agentKeyId: "key",
      organizationId: "team",
      organizationView: "agent-inboxes",
      tab: "organization",
    },
    { mailboxId: "123", tab: "mailboxes" },
  ])("survives a trip through the URL: %j", (location) => {
    const url = stringifySearch(openSettings(location)({}));
    expect(readUrl(url).settings).toStrictEqual(
      settingsLocationSchema.parse(location)
    );
    expect(stringifySearch(readUrl(url))).toBe(url);
  });

  it("falls back to Preferences for an unknown page and stays closed without one", () => {
    expect(readUrl("?settings=missing").settings?.tab).toBe("overview");
    expect(readUrl("?settings=").settings).toBeUndefined();
    expect(readUrl("").settings).toBeUndefined();
  });

  it("keeps the page underneath when settings open and close", () => {
    const page = { mailbox: "sent", threadId: "thread" };
    const open = openSettings({ tab: "billing" })(page);
    expect(open).toMatchObject(page);
    expect(stringifySearch(closeSettings(open))).toBe(stringifySearch(page));
  });

  it("does not count as opening mail", () => {
    expect(isWorkspaceStart("?settings=billing")).toBeTruthy();
    expect(isWorkspaceStart("?settings=billing&threadId=1")).toBeFalsy();
  });

  it("leads nested pages back to the page they came from", () => {
    expect(parent({ tab: "mailboxes" })).toBeNull();
    expect(
      parent({ mailboxId: "1", organizationId: "team", tab: "mailboxes" })
    ).toStrictEqual({ organizationId: "team", tab: "mailboxes" });
    expect(
      parent({
        divisionId: "1",
        organizationId: "team",
        organizationView: "divisions",
        tab: "organization",
      })
    ).toStrictEqual({
      organizationId: "team",
      organizationView: "divisions",
      tab: "organization",
    });
  });
});
