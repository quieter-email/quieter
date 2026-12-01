import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { setMailDomainCatchAll } from "../src/mail-domain/catch-all";
import { createManagedMailboxInputSchema } from "../src/mailbox/managed-grants";
import { resolveComposeSenderAddress } from "../src/mailbox/sender";

const fixture = vi.hoisted(() => ({
  catchAll: { address: "*@example.test", id: "catch-all", name: "Team inbox" },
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
  provider: "managed" as const,
};

describe("managed mailbox catch-all", () => {
  beforeEach(() => {
    fixture.catchAll = {
      address: "*@example.test",
      id: "catch-all",
      name: "Team inbox",
    };
    fixture.receivingDomain = { mode: "send_and_receive", status: "verified" };
    fixture.query.mockImplementation(async (sql, params) => {
      await Promise.resolve();
      if (sql.includes("for update")) {
        return {
          rows: [
            [
              fixture.catchAll.address,
              fixture.catchAll.id,
              fixture.catchAll.name,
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
            params.includes(fixture.catchAll.id) &&
            params.includes(fixture.receivingDomain.mode) &&
            params.includes(fixture.receivingDomain.status)
              ? [["example.test"]]
              : [],
        };
      }
      if (sql.startsWith('select "id" from "mailbox"')) {
        return {
          rows: params.includes("owned@example.test")
            ? [["other-mailbox"]]
            : [],
        };
      }
      if (sql.startsWith('update "mailDomain"')) {
        fixture.catchAll.id = "";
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

    test.each([
      "owned@example.test",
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

    test.each([null, "another-mailbox"])(
      "preserves a wildcard mailbox when asked to set the catch-all to %s",
      async (mailboxId) => {
        await expect(
          setMailDomainCatchAll({ ...domain, mailboxId })
        ).rejects.toMatchObject({ code: "CONFLICT" });
        expect(fixture.catchAll.id).toBe("catch-all");
      }
    );

    test("clears the catch-all when the mailbox has a real address", async () => {
      fixture.catchAll.address = "inbox@example.test";
      await expect(
        setMailDomainCatchAll({ ...domain, mailboxId: null })
      ).resolves.toMatchObject({ catchAll: null });
      expect(fixture.catchAll.id).toBe("");
    });
  });
});
