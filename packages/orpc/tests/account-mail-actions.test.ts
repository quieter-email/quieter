import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";

import { registerAccountActionTools } from "../src/account-actions/account";
import type { ActionResult } from "../src/account-actions/contracts";
import {
  prepareMailInput,
  previewPreparedMailInput,
  withMailLinks,
} from "../src/account-actions/mail";
import { mailInputSchemas } from "../src/mail/inputs";
import { hashRequest } from "../src/request-hash";

const mailboxId = "mailbox/owner";
const message = {
  recipients: { to: "recipient@example.test" },
  sendOperationId: "4e2ebcc8-0444-468a-8c43-45ca7ca96897",
  subject: "A message",
};

describe(prepareMailInput, () => {
  test("accepts an HTML-only send and decodes base64 files without editor metadata", async () => {
    const rawInput = {
      mailboxId,
      message: {
        ...message,
        attachments: [
          { file: { base64: "aGk=" }, mimeType: "text/plain", name: "hi.txt" },
        ],
        bodyHtml: '<p>Hello<img src="cid:image@example.test"></p>',
        inlineImages: [
          {
            contentId: "image@example.test",
            file: { base64: "aGk=" },
            mimeType: "image/png",
            name: "image.png",
          },
        ],
      },
    };
    const { input, preview } = prepareMailInput("mail.sendMessage", rawInput);
    const parsed = mailInputSchemas.sendMessage.parse(input);
    const [attachment] = parsed.message.attachments;
    const [image] = parsed.message.inlineImages;

    expect(parsed.message).toMatchObject({
      bodyText: "",
      localId: message.sendOperationId,
      sendOperationId: message.sendOperationId,
    });
    expect(attachment).toMatchObject({
      isInline: false,
      size: 2,
    });
    await expect(attachment?.file?.text()).resolves.toBe("hi");
    expect(image).toMatchObject({
      contentId: "image@example.test",
      size: 2,
    });
    expect(image).not.toHaveProperty("isInline");
    expect(attachment?.id).toBeTruthy();
    expect(image?.id).toBeTruthy();
    expect(attachment?.id).not.toBe(image?.id);
    await expect(image?.file?.text()).resolves.toBe("hi");
    expect(JSON.stringify(preview)).not.toContain("aGk=");
    const replay = prepareMailInput("mail.sendMessage", rawInput);
    expect(
      hashRequest({
        preview: previewPreparedMailInput("mail.sendMessage", replay.input),
      })
    ).toBe(
      hashRequest({
        preview: previewPreparedMailInput("mail.sendMessage", input),
      })
    );
  });

  test.each([undefined, null, ""])(
    "accepts an empty new draft with draftId %j",
    (draftId) => {
      const { input } = prepareMailInput("mail.saveDraft", {
        draft: { draftId, localId: "unsent" },
        mailboxId,
      });

      expect(mailInputSchemas.saveDraft.parse(input).draft).toMatchObject({
        bodyHtml: "",
        bodyText: "",
        recipients: { to: "" },
        subject: "",
      });
    }
  );

  test.each([
    { bodyText: "Updated", subject: "Subject" },
    {
      bodyText: "Updated",
      recipients: { cc: "copy@example.test" },
      subject: "Subject",
    },
    { bodyText: "Updated", recipients: { to: "" } },
    { recipients: { to: "" }, subject: "Subject" },
  ])("rejects an incomplete draft update %j", (draft) => {
    expect(() =>
      prepareMailInput("mail.saveDraft", {
        draft: { ...draft, draftId: "saved", localId: "unsent" },
        mailboxId,
      })
    ).toThrow(ORPCError);
  });

  test("accepts a complete update that explicitly clears the draft fields", () => {
    const { input } = prepareMailInput("mail.saveDraft", {
      draft: {
        bodyHtml: "",
        draftId: "saved",
        localId: "unsent",
        recipients: { to: "" },
        subject: "",
      },
      mailboxId,
    });

    expect(mailInputSchemas.saveDraft.parse(input).draft).toMatchObject({
      bodyHtml: "",
      bodyText: "",
      draftId: "saved",
      recipients: { to: "" },
      subject: "",
    });
  });

  test.each([
    ["mail.sendMessage", "message"],
    ["mail.sendDraft", "draft"],
    ["scheduledSends.create", "message"],
  ])("requires an explicit body for %s", (action, field) => {
    expect(() =>
      prepareMailInput(action, { [field]: message, mailboxId })
    ).toThrow(
      expect.objectContaining({
        code: "BAD_REQUEST",
        message: "Provide bodyText, bodyHtml, or both.",
      })
    );

    const attachmentOnly = {
      ...message,
      attachments: [
        { file: { base64: "aGk=" }, mimeType: "text/plain", name: "hi.txt" },
      ],
      bodyText: "",
    };
    expect(
      prepareMailInput(action, { [field]: attachmentOnly, mailboxId }).input[
        field
      ]
    ).toMatchObject({ bodyText: "" });
  });

  test("accepts a plain-text draft without recipients or subject", () => {
    const { input } = prepareMailInput("mail.saveDraft", {
      draft: {
        bodyText: "Work in progress",
        localId: "unsent",
      },
      mailboxId,
    });

    expect(mailInputSchemas.saveDraft.parse(input).draft).toMatchObject({
      bodyHtml: "",
      bodyText: "Work in progress",
      recipients: { bcc: "", cc: "", to: "" },
      subject: "",
    });
  });

  test.each([
    ["mail.sendMessage", "message"],
    ["mail.sendDraft", "draft"],
    ["scheduledSends.create", "message"],
  ])("requires a To recipient for %s", (action, field) => {
    expect(() =>
      prepareMailInput(action, {
        [field]: { ...message, bodyText: "Hello", recipients: {} },
        mailboxId,
      })
    ).toThrow(ORPCError);
  });
});

describe(registerAccountActionTools, () => {
  test.each([
    ["mail.saveDraft", "draft", false],
    ["mail.sendMessage", "message", true],
    ["mail.sendDraft", "draft", true],
    ["scheduledSends.create", "message", true],
  ])(
    "publishes the accepted compose fields for %s",
    async (action, field, sending) => {
      let findAction: (() => Promise<ActionResult>) | undefined;
      registerAccountActionTools(
        {
          registerTool: (name, config, handler) => {
            if (name === "quieter_find_actions") {
              findAction = async () =>
                await handler(config.inputSchema.parse({ action }));
            }
          },
        },
        {
          account: { id: "owner" },
          context: { db, headers: new Headers() },
          principal: "owner",
          webOrigin: "https://mail.example.test",
        }
      );

      const result = await findAction?.();
      const requiredFields = z.object({
        required: z.array(z.string()).default([]),
      });
      const attachmentArray = z.object({ items: requiredFields });
      const compose = requiredFields.extend({
        properties: z.object({
          attachments: attachmentArray,
          bodyHtml: z.object({ description: z.string() }),
          bodyText: z.object({ description: z.string() }),
          inlineImages: attachmentArray,
          recipients: requiredFields,
        }),
      });
      const description = z
        .object({
          inputSchema: z.object({
            properties: z.record(z.string(), z.unknown()),
          }),
        })
        .parse(result?.structuredContent?.result);
      const fields = compose.parse(description.inputSchema.properties[field]);

      expect(fields.required).not.toContain("bodyHtml");
      expect(fields.required).not.toContain("bodyText");
      expect(fields.required.includes("recipients")).toBe(sending);
      expect(fields.required.includes("subject")).toBe(sending);
      expect(fields.properties.recipients.required.includes("to")).toBe(
        sending
      );
      for (const metadata of ["id", "isInline", "size"]) {
        expect(fields.properties.attachments.items.required).not.toContain(
          metadata
        );
        expect(fields.properties.inlineImages.items.required).not.toContain(
          metadata
        );
      }
      expect(fields.properties.bodyText.description).toMatch(/bodyHtml/u);
      expect(fields.properties.bodyHtml.description).toMatch(/bodyText/u);
    }
  );
});

describe(withMailLinks, () => {
  test.each([
    "mail.sendMessage",
    "mail.sendDraft",
    "mail.getComposeSendStatus",
  ])("links a sent message from %s to its mailbox and thread", (action) => {
    const result = withMailLinks(
      action,
      { mailboxId },
      {
        id: "message+id",
        messageId: null,
        status: "accepted",
        threadId: "thread&reply",
      },
      "https://mail.example.test"
    );

    expect(result).toMatchObject({
      status: "accepted",
      webUrl:
        "https://mail.example.test/?mailboxId=mailbox%2Fowner&messageId=message%2Bid&threadId=thread%26reply",
    });
  });

  test("returns the receipt alone when the provider did not return a thread", () => {
    const result = { id: "message", status: "accepted", threadId: null };

    expect(
      withMailLinks(
        "mail.sendMessage",
        { mailboxId },
        result,
        "https://mail.example.test"
      )
    ).toBe(result);
  });
});
