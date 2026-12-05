import { buildComposeDraftFromMessageAction } from "@quieter/app/features/compose/domain/compose-actions";
import {
  composeMessageInputSchema,
  getUnresolvedSnippetFields,
} from "@quieter/mail/compose/schema";
import { getAuthoredSnippetContent } from "@quieter/mail/compose/snippet-quotes";
import type { MessageListItem } from "@quieter/mail/messages";
import { createScheduledSendSchema } from "@quieter/mail/scheduled-send";
import { describe, expect, test } from "vite-plus/test";

const received: MessageListItem = {
  bodyHtml: "<p>Received {{?source}}</p>",
  bodyText: "Received {{?source}}",
  from: "Sender <sender@example.test>",
  id: "received-message",
  internalDate: "1794787200000",
  messageHeaderId: "<received@example.test>",
  subject: "A received message",
  threadId: "received-thread",
  to: "Reader <reader@example.test>",
};

const prepareMessage = (
  action: Parameters<typeof buildComposeDraftFromMessageAction>[0]["action"],
  source = received
) => {
  const quote = buildComposeDraftFromMessageAction({
    action,
    currentUserEmail: "reader@example.test",
    message: source,
  });
  if (quote.draftAnchor === null || quote.draftAnchor === undefined) {
    throw new Error("A message action must identify its source.");
  }
  return {
    ...quote,
    bodyHtml: `<p>My response.</p>${quote.bodyHtml}`,
    bodyText: `My response.\n\n${quote.bodyText}`,
    draftAnchor: quote.draftAnchor,
    recipients: { bcc: "", cc: "", to: "sender@example.test" },
  };
};

const getValidationInput = (
  message: Parameters<typeof getAuthoredSnippetContent>[0],
  source: Parameters<typeof getAuthoredSnippetContent>[1]
) => {
  const { authoredBodyHtml, authoredBodyText } = getAuthoredSnippetContent(
    message,
    source
  );
  return { bodyHtml: authoredBodyHtml, bodyText: authoredBodyText };
};

describe("snippet admission for inherited message quotes", () => {
  test.each(["reply", "forward"] as const)(
    "extracts proven inherited content for contextual %s admission",
    (action) => {
      const quote = buildComposeDraftFromMessageAction({
        action,
        currentUserEmail: "reader@example.test",
        message: received,
      });
      const message = {
        ...quote,
        bodyHtml: `<p>My response.</p>${quote.bodyHtml}`,
        bodyText: `My response.\n\n${quote.bodyText}`,
        recipients: { bcc: "", cc: "", to: "sender@example.test" },
      };

      const authored = getValidationInput(message, received);
      expect(getUnresolvedSnippetFields(authored)).toHaveLength(0);
      expect(
        composeMessageInputSchema.safeParse({ ...message, ...authored }).success
      ).toBeTruthy();
      expect(
        createScheduledSendSchema.safeParse({
          mailboxId: "mailbox",
          message: { ...message, ...authored },
          sendAt: "2027-01-01T09:00:00Z",
          timeZone: "UTC",
        }).success
      ).toBeTruthy();

      expect(
        getUnresolvedSnippetFields(
          getValidationInput(
            {
              ...message,
              bodyHtml: `<p>{{?source}} {{?authored}}</p>${quote.bodyHtml}`,
              bodyText: `{{?source}} {{?authored}}\n\n${quote.bodyText}`,
            },
            received
          )
        )
      ).toStrictEqual(["source", "authored"]);
      expect(getUnresolvedSnippetFields(message)).toContain("source");
    }
  );

  test("keeps modified quotes and new fields inside quotes under ordinary validation", () => {
    const message = prepareMessage("reply");
    for (const bodyHtml of [
      message.bodyHtml.replace("Received", "Edited"),
      message.bodyHtml.replace("Received", "Received {{?authored}}"),
      message.bodyHtml.replace("Received", "Received {{?source}}"),
    ]) {
      const authored = getValidationInput({ ...message, bodyHtml }, received);
      expect(getUnresolvedSnippetFields(authored)).toContain("source");
    }
  });

  test("requires matching source identity and the complete source quote", () => {
    const message = prepareMessage("reply");
    for (const input of [
      { ...message, draftAnchor: null },
      {
        ...message,
        draftAnchor: { ...message.draftAnchor, sourceMessageId: "different" },
      },
      {
        ...message,
        bodyHtml:
          '<p>My response.</p><blockquote data-compose-quote="body">{{?source}}</blockquote>',
        bodyText: "My response.\n{{?source}}",
      },
    ]) {
      expect(
        getUnresolvedSnippetFields(getValidationInput(input, received))
      ).toContain("source");
    }
    expect(
      getUnresolvedSnippetFields(
        getValidationInput(message, {
          ...received,
          threadId: "other-thread",
        })
      )
    ).toContain("source");
  });

  test("validates fields in either authored alternative", () => {
    const message = prepareMessage("reply");
    expect(
      getUnresolvedSnippetFields(
        getValidationInput(
          {
            ...message,
            bodyText: `{{?plainOnly}}\n${message.bodyText}`,
          },
          received
        )
      )
    ).toContain("plainOnly");
    expect(
      getUnresolvedSnippetFields(
        getValidationInput(
          {
            ...message,
            bodyHtml: `<p>{{?htmlOnly}}</p>${message.bodyHtml}`,
          },
          received
        )
      )
    ).toContain("htmlOnly");
  });

  test("retains copied sender and subject markers while rejecting new header fields", () => {
    const source = {
      ...received,
      from: '"{{?sender}}" <sender@example.test>',
      subject: "Topic {{?subject}}",
    };
    const message = prepareMessage("forward", source);
    expect(
      getUnresolvedSnippetFields(getValidationInput(message, source))
    ).toHaveLength(0);
    expect(
      getUnresolvedSnippetFields(
        getValidationInput(
          {
            ...message,
            bodyHtml: message.bodyHtml.replace("Topic", "{{?newHeader}} Topic"),
          },
          source
        )
      )
    ).toContain("newHeader");
  });

  test("keeps ambiguous duplicate quote groups under full validation", () => {
    const message = prepareMessage("reply");
    expect(
      getUnresolvedSnippetFields(
        getValidationInput(
          {
            ...message,
            bodyHtml: message.bodyHtml + message.bodyHtml,
            bodyText: message.bodyText + message.bodyText,
          },
          received
        )
      )
    ).toContain("source");
  });
});
