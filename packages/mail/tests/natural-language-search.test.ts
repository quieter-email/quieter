import { describe, expect, test } from "vite-plus/test";

import { parseNaturalLanguageMailSearch } from "../src/natural-language-search";

const NOW = new Date(2026, 7, 22, 15, 30);

const parse = (text: string, labels: string[] = []) =>
  parseNaturalLanguageMailSearch({ labels, now: NOW, text });

describe("natural language mail search", () => {
  test("captures multi-word sender names and stops at date boundaries", () => {
    const result = parse("from mary ann lee this week");

    expect(result.filters).toStrictEqual([
      { type: "from", value: "mary ann lee" },
      { type: "after", value: "2026/8/17" },
    ]);
  });
});
