import { db } from "@quieter/database/client";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { setMailDomainCatchAll } from "../src/mail-domain/catch-all";
import { createManagedMailboxInputSchema } from "../src/mailbox/managed-grants";
import { resolveComposeSenderAddress } from "../src/mailbox/sender";

const fixture = vi.hoisted(() => ({
  catchAllMailboxId: "catch-all",
  privateAddressConnected: true,
  query:
    vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: unknown[][] }>>(),
  receivingDomain: { mode: "send_and_receive", status: "verified" },
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- Run the real SQL builders against a proxy for the test rows.
vi.mock("@quieter/database/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  const database = drizzle(fixture.query);
  return {
    db: Object.assign(database, {
      transaction: async <Result>(
        run: (transaction: typeof database) => Promise<Result>
      ): Promise<Result> => await run(database),
    }),
  };
});

vi.mock(import("../src/mail-domain/billing"), () => ({
  assertDomainBillingAccess: vi.fn<() => Promise<void>>(),
}));

const mailbox = {
  emailAddress: "*@example.test",
  id: "catch-all",
  organizationId: "team-id",
  provider: "managed" as const,
};

describe("managed mailbox catch-all", () => {
  beforeEach(() => {
    fixture.catchAllMailboxId = "catch-all";
    fixture.privateAddressConnected = true;
    fixture.receivingDomain = { mode: "send_and_receive", status: "verified" };
    fixture.query.mockImplementation(async (sql, params) => {
      await Promise.resolve();
      if (sql.includes("for update")) {
        return {
          rows: [
            [
              "example.test",
              "domain-id",
              fixture.receivingDomain.mode,
              fixture.receivingDomain.status,
            ],
          ],
        };
      }
      if (sql.startsWith('select "mailDomain"."domain"')) {
        return {
          rows:
            params.includes(fixture.catchAllMailboxId) &&
            params.includes(fixture.receivingDomain.mode) &&
            params.includes(fixture.receivingDomain.status)
              ? [["example.test"]]
              : [],
        };
      }
      if (sql.startsWith("select pg_advisory_xact_lock")) {
        return { rows: [] };
      }
      if (sql.startsWith('select "id" from "mailbox"')) {
        const reserved = [
          {
            address: "owned@example.test",
            organizationId: mailbox.organizationId,
            provider: "managed",
          },
          {
            address: "private@example.test",
            organizationId: "another-team",
            provider: "gmail",
          },
        ].some(
          ({ address, organizationId, provider }) =>
            params.includes(address) &&
            (provider !== "gmail" || fixture.privateAddressConnected) &&
            (!sql.includes('"organizationId" =') ||
              params.includes(organizationId)) &&
            (!sql.includes('"provider" =') || params.includes(provider))
        );
        return {
          rows: reserved ? [["other-mailbox"]] : [],
        };
      }
      if (sql.startsWith('update "mailDomain"')) {
        fixture.catchAllMailboxId = "";
        return { rows: [] };
      }
      throw new Error(`Unexpected fixture query: ${sql}`);
    });
  });

  describe(resolveComposeSenderAddress, () => {
    test("allows a normalized domain address on the catch-all mailbox", async () => {
      await expect(
        resolveComposeSenderAddress({
          mailbox,
          mode: "send",
          senderAddress: " Sales+Help@EXAMPLE.TEST ",
        })
      ).resolves.toBe("sales+help@example.test");
    });

    test("rejects a sender reserved after the draft was saved", async () => {
      const senderAddress = "private@example.test";
      fixture.privateAddressConnected = false;
      await expect(
        resolveComposeSenderAddress({ mailbox, mode: "draft", senderAddress })
      ).resolves.toBe(senderAddress);

      fixture.privateAddressConnected = true;
      await expect(
        db.transaction(
          async (transaction) =>
            await resolveComposeSenderAddress(
              { mailbox, mode: "send", senderAddress },
              transaction
            )
        )
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    test.each([
      "owned@example.test",
      "private@example.test",
      "sales@elsewhere.test",
      "*@example.test",
      "someone*@example.test",
      "Sales <sales@example.test>",
      "first@example.test,second@example.test",
    ])("rejects unauthorized or malformed sender %s", async (senderAddress) => {
      await expect(
        resolveComposeSenderAddress({
          mailbox,
          mode: "send",
          senderAddress,
        })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    test("requires a real sender to send but permits drafts without one", async () => {
      await expect(
        resolveComposeSenderAddress({ mailbox, mode: "draft" })
      ).resolves.toBe(mailbox.emailAddress);
      await expect(
        resolveComposeSenderAddress({ mailbox, mode: "send" })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    test("allows a regular mailbox and Gmail to send from their own address only", async () => {
      for (const provider of ["managed", "gmail"] as const) {
        const regularMailbox = {
          ...mailbox,
          emailAddress: "support@example.test",
          id: "regular",
          provider,
        };
        await expect(
          resolveComposeSenderAddress({
            mailbox: regularMailbox,
            mode: "send",
            senderAddress: "Support@Example.Test",
          })
        ).resolves.toBe("support@example.test");
        await expect(
          resolveComposeSenderAddress({
            mailbox: regularMailbox,
            mode: "send",
            senderAddress: "sales@example.test",
          })
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      }
    });

    test.each([
      { mode: "send_only", status: "verified" },
      { mode: "send_and_receive", status: "pending_dns" },
    ])(
      "requires the receiving domain to be verified and inbound-enabled",
      async (domain) => {
        fixture.receivingDomain = domain;
        await expect(
          resolveComposeSenderAddress({
            mailbox,
            mode: "send",
            senderAddress: "sales@example.test",
          })
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      }
    );
  });

  describe("createManagedMailbox input", () => {
    const organizationId = "team-id";
    const emailAddress = "inbox@example.test";
    const domain = "example.test";

    test.each([
      { emailAddress },
      { emailAddress, receiveWholeDomain: true },
      { domain, receiveWholeDomain: true },
    ])("accepts a real address or a whole-domain mailbox", (input) => {
      expect(
        createManagedMailboxInputSchema.safeParse({ organizationId, ...input })
          .success
      ).toBeTruthy();
    });

    test.each([
      {},
      { domain, emailAddress, receiveWholeDomain: true },
      { domain },
      { domain, receiveWholeDomain: false },
      { domain: "example.test@elsewhere.test", receiveWholeDomain: true },
      { emailAddress: "*@example.test", receiveWholeDomain: true },
    ])("rejects ambiguous or invalid mailbox addresses", (input) => {
      expect(
        createManagedMailboxInputSchema.safeParse({ organizationId, ...input })
          .success
      ).toBeFalsy();
    });
  });

  describe(setMailDomainCatchAll, () => {
    const domain = { domainId: "domain-id", organizationId: "team-id" };

    test("disables catch-all delivery while preserving the mailbox", async () => {
      await expect(
        setMailDomainCatchAll({ ...domain, mailboxId: null })
      ).resolves.toMatchObject({ catchAll: null });
      expect(fixture.catchAllMailboxId).toBe("");
    });
  });
});
