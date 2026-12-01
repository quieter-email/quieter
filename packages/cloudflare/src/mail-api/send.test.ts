import {
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
} from "@quieter/mail/public-api";
import type { sendOrganizationMailMessage } from "@quieter/orpc/organization-mail";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { reportServerError } from "../public-http/runtime";
import { handleSendRequest } from "./send";

const mocks = vi.hoisted(() => ({
  authenticate:
    vi.fn<
      (request: Request) => Promise<{ organizationId: string } | Response>
    >(),
  send: vi.fn<typeof sendOrganizationMailMessage>(),
}));
vi.mock(import("../public-http/organization-api-auth"), () => ({
  authorizeOrganizationApiKey: mocks.authenticate,
}));
vi.mock(import("../public-http/runtime"), () => ({
  reportServerError: vi.fn<typeof reportServerError>(),
}));
vi.mock(import("@quieter/orpc/organization-mail"), async (original) => ({
  ...(await original()),
  sendOrganizationMailMessage: mocks.send,
}));

const post = async (from: string, compatible = true) =>
  await handleSendRequest(
    new Request("https://quieter.email/api/send", {
      body: JSON.stringify({
        from,
        subject: "Hello",
        text: "Hello",
        to: "to@example.com",
      }),
      headers: compatible
        ? {
            [API_VERSION_HEADER]: API_COMPATIBILITY_DATE,
            "content-type": "application/json",
          }
        : {},
      method: "POST",
    })
  );

describe("transactional send REST sender boundary", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authenticate.mockResolvedValue({ organizationId: "team-a" });
    mocks.send.mockResolvedValue({ messageId: "synthetic", sent: true });
  });

  test.each([
    "victim@victim.example ( <sender@attacker.example>",
    "one@example.com, Two <two@example.com>",
    "Team: sender@example.com;",
  ])("rejects ambiguous From before dispatch %s", async (from) => {
    const response = await post(from);
    expect(response.status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  test("keeps the version contract and legitimate display sender", async () => {
    const rejected = await post("Demo <sender@example.com>", false);
    expect(rejected.status).toBe(400);
    expect(mocks.authenticate).not.toHaveBeenCalled();
    const accepted = await post("Demo <sender@example.com>");
    expect(accepted.status).toBe(201);
    expect(accepted.headers.get(API_VERSION_HEADER)).toBe(
      API_COMPATIBILITY_DATE
    );
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "team-a" })
    );
  });
});
