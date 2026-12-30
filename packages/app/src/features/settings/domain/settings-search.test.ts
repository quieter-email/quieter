import { describe, expect, it } from "vite-plus/test";

import { groupSettingsEntries, matchSettingsEntries } from "./settings-search";

const search = (query: string) =>
  matchSettingsEntries(query, { includeDevelopment: false });

describe("settings search", () => {
  it("uses close spellings only when nothing matches as typed", () => {
    expect(search("members").map(({ title }) => title)).not.toContain("Theme");
    expect(search("kebyoard").map(({ title }) => title)).toContain(
      "Keyboard shortcuts"
    );
  });

  it("puts the group with the closest match first", () => {
    const [group] = groupSettingsEntries(search("theme"));
    expect(group?.entries.at(0)?.title).toBe("Theme");
  });
});
