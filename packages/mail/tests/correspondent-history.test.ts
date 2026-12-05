import { describe, expect, test } from "vite-plus/test";

import {
  getHistoryCorrespondents,
  matchesHistoryCorrespondent,
} from "../src/correspondent-history";

describe("history correspondents", () => {
  test("collects envelope participants in order and keeps the first useful name", () => {
    const correspondents = getHistoryCorrespondents([
      {
        bcc: "bare@example.test",
        cc: "alex+plan@EXAMPLE.test",
        from: '"Doe, Alex" <ALEX+Plan@example.test>',
        to: "Reviewers: unnamed@example.test, Other <other@example.test>;",
      },
      {
        bcc: "Alex <alex@example.test>",
        cc: "Replacement <other@example.test>",
        from: '"  " <bare@example.test>',
        to: "Named Later <UNNAMED@example.test>",
      },
    ]);

    expect(correspondents).toMatchObject([
      { email: "alex+plan@example.test", name: "Doe, Alex" },
      { email: "unnamed@example.test", name: "Named Later" },
      { email: "other@example.test", name: "Other" },
      { email: "bare@example.test", name: null },
      { email: "alex@example.test", name: "Alex" },
    ]);
    expect(correspondents).toHaveLength(5);
  });

  test("ignores invalid addresses, display-name identities and reply-to", () => {
    const message = {
      bcc: "valid+tag@example.test",
      cc: "No Address, invalid@localhost, Invalid <broken@@example.test>",
      from: '"identity@example.test" <actual@example.test>',
      replyTo: "reply@example.test",
      to: "Another <actual@EXAMPLE.test>",
    };
    const correspondents = getHistoryCorrespondents([message]);

    expect(correspondents).toMatchObject([
      { email: "actual@example.test", name: "identity@example.test" },
      { email: "valid+tag@example.test", name: null },
    ]);
    expect(correspondents).toHaveLength(2);
    for (const email of [
      "identity@example.test",
      "reply@example.test",
      "invalid@localhost",
      "broken@@example.test",
      "valid@example.test",
      " valid+tag@example.test ",
    ]) {
      expect(matchesHistoryCorrespondent(message, email)).toBeFalsy();
    }
    expect(
      matchesHistoryCorrespondent(message, "valid+tag@example.test")
    ).toBeTruthy();
    expect(
      matchesHistoryCorrespondent(message, "VALID+TAG@example.test")
    ).toBeFalsy();
  });

  test("keeps extraction and matching eligibility in parity", () => {
    const messages = [
      { from: "draft@example.test", labelIds: ["INBOX", "DRAFT"] },
      { labelIds: ["SENT", "SPAM"], to: "spam@example.test" },
      { cc: "trash@example.test", labelIds: ["DONE", "TRASH"] },
      { bcc: "archived@example.test", labelIds: [] },
      { from: "sent@example.test", labelIds: ["SENT"] },
      { labelIds: ["DONE"], to: "done@example.test" },
    ];
    const correspondents = getHistoryCorrespondents(messages);

    expect(correspondents).toMatchObject([
      { email: "archived@example.test" },
      { email: "sent@example.test" },
      { email: "done@example.test" },
    ]);
    expect(correspondents).toHaveLength(3);
    for (const email of [
      "draft@example.test",
      "spam@example.test",
      "trash@example.test",
    ]) {
      expect(
        messages.some((message) => matchesHistoryCorrespondent(message, email))
      ).toBeFalsy();
    }
    for (const email of [
      "archived@example.test",
      "sent@example.test",
      "done@example.test",
    ]) {
      expect(
        messages.some((message) => matchesHistoryCorrespondent(message, email))
      ).toBeTruthy();
    }
  });
});
