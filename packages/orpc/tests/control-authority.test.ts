import { ORPCError } from "@orpc/server";
import { getMailboxCapabilities } from "@quieter/mail/data-plane";
import { describe, expect, test, vi } from "vite-plus/test";

import { createControlAuthorizer } from "../src/control/authority";
import type { ControlAuthorizationServices } from "../src/control/authority";

const createServices = () => ({
  assertCalendarAccess: vi
    .fn<ControlAuthorizationServices["assertCalendarAccess"]>()
    .mockResolvedValue(),
  assertOrganizationAccess: vi
    .fn<ControlAuthorizationServices["assertOrganizationAccess"]>()
    .mockResolvedValue(),
  getMailboxAccess: vi
    .fn<ControlAuthorizationServices["getMailboxAccess"]>()
    .mockResolvedValue({
      capabilities: getMailboxCapabilities({ provider: "gmail" }),
      organizationId: "team-a",
    }),
  getSession: vi
    .fn<ControlAuthorizationServices["getSession"]>()
    .mockResolvedValue({
      expiresAt: new Date(Date.now() + 60_000),
      sessionId: "session-a",
      userId: "user-a",
    }),
});

const mailboxTarget = {
  kind: "mailbox",
  mailboxId: "mailbox-a",
  organizationId: "team-a",
} as const;

describe("management authority", () => {
  test.each([
    new Headers({ "x-api-key": "transactional-test-key" }),
    new Headers({ "api-key": "transactional-test-key" }),
  ])(
    "rejects transactional key headers before management authentication",
    async (headers) => {
      const services = createServices();
      const control = createControlAuthorizer(
        { operations: ["mail.read_thread"], scopes: ["mail:read"] },
        services
      );
      await expect(
        control.authorize({
          headers: new Headers(headers),
          operation: "mail.read_thread",
          target: mailboxTarget,
        })
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      expect(services.getSession).not.toHaveBeenCalled();
      expect(services.getMailboxAccess).not.toHaveBeenCalled();
    }
  );

  test("requires a live session for discovery and execution", async () => {
    const services = createServices();
    const control = createControlAuthorizer(
      { operations: ["mail.read_thread"], scopes: ["mail:read"] },
      services
    );
    services.getSession.mockResolvedValueOnce(null);
    await expect(
      control.discover({ headers: new Headers(), target: mailboxTarget })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    services.getSession.mockResolvedValueOnce({
      expiresAt: new Date(0),
      sessionId: "expired-session",
      userId: "user-a",
    });
    await expect(
      control.authorize({
        headers: new Headers(),
        operation: "mail.read_thread",
        target: mailboxTarget,
      })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  test("derives read versus write capability from the current managed-mail grant", async () => {
    const services = createServices();
    services.getMailboxAccess.mockResolvedValue({
      capabilities: getMailboxCapabilities({
        provider: "managed",
        role: "reader",
      }),
      organizationId: "team-a",
    });
    const control = createControlAuthorizer(
      {
        operations: ["mail.read_thread", "mail.set_read"],
        scopes: ["mail:read", "mail:write"],
      },
      services
    );
    const visible = await control.discover({
      headers: new Headers(),
      target: mailboxTarget,
    });
    expect(visible.map((operation) => operation.id)).toContain(
      "mail.read_thread"
    );
    expect(visible.map((operation) => operation.id)).not.toContain(
      "mail.set_read"
    );
    await expect(
      control.authorize({
        headers: new Headers(),
        operation: "mail.set_read",
        target: mailboxTarget,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("does not turn an organization or mailbox grant into another user's calendar access", async () => {
    const services = createServices();
    const control = createControlAuthorizer(
      {
        operations: ["calendar.events", "organization.read"],
        scopes: ["calendar:read", "organization:read"],
      },
      services
    );
    await expect(
      control.authorize({
        headers: new Headers(),
        operation: "calendar.events",
        target: mailboxTarget,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    services.assertCalendarAccess.mockRejectedValue(new ORPCError("NOT_FOUND"));
    await expect(
      control.authorize({
        headers: new Headers(),
        operation: "calendar.events",
        target: { connectionId: "another-users-account", kind: "calendar" },
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(services.assertCalendarAccess).toHaveBeenCalledWith({
      connectionId: "another-users-account",
      userId: "user-a",
    });
    expect(services.assertOrganizationAccess).not.toHaveBeenCalled();
  });
});
