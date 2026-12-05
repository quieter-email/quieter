import { describe, expect, test } from "vite-plus/test";

import { readCapturedLabelIds } from "../src/capture";

describe("captured label ids", () => {
  test("reads a stored json string of labels as the label list", () => {
    expect(readCapturedLabelIds('["SENT","INBOX"]')).toStrictEqual([
      "SENT",
      "INBOX",
    ]);
  });

  test("rejects a stored label value that is not a list of labels", () => {
    expect(() => readCapturedLabelIds(JSON.stringify({ INBOX: true }))).toThrow(
      TypeError
    );
  });
});
