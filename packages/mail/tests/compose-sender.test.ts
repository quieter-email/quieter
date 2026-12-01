import { describe, expect, test } from "vite-plus/test";

import { pickReplySenderAddress } from "../src/compose/sender";

const mailbox = {
  mailboxAddress: "*@example.test",
  senderDomain: "example.test",
};

describe(pickReplySenderAddress, () => {
  test("prefers the envelope recipient and extracts normalized addresses from display names", () => {
    expect(
      pickReplySenderAddress({
        ...mailbox,
        cc: ["cc@example.test"],
        deliveredTo: [
          "*@example.test",
          "Other <not-us@elsewhere.test>",
          '"Williams, Alex" < Sales+FAQ@EXAMPLE.TEST >',
        ],
        from: "sender@example.test",
        isOutbound: false,
        to: ["Support <support@example.test>"],
      })
    ).toBe("sales+faq@example.test");
  });

  test.each([
    { cc: ["cc@example.test"], expected: "", to: ["TO@example.test"] },
    {
      cc: ["cc@example.test"],
      expected: "cc@example.test",
      to: ["malformed, to@example.test"],
    },
    { cc: ["cc@sub.example.test"], expected: "", to: [] },
  ])(
    "uses a unique same-domain recipient when delivery metadata is absent",
    ({ cc, expected, to }) => {
      expect(
        pickReplySenderAddress({
          ...mailbox,
          cc,
          deliveredTo: [],
          from: "Sent <sent@example.test>",
          isOutbound: false,
          to,
        })
      ).toBe(expected);
    }
  );

  test.each([
    { address: "inbox@example.test", expected: "inbox@example.test" },
    { address: "*@example.test", expected: "" },
  ])(
    "falls back to a real mailbox address when there's no match",
    ({ address, expected }) => {
      expect(
        pickReplySenderAddress({
          ...mailbox,
          cc: [],
          deliveredTo: [],
          from: "external@elsewhere.test",
          isOutbound: false,
          mailboxAddress: address,
          to: ["*@example.test", "some*one@example.test"],
        })
      ).toBe(expected);
    }
  );
});
