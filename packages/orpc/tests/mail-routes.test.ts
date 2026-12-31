import {
  inboundMailPause,
  mailDomain,
  mailDomainCleanup,
  mailReceiptRoute,
} from "@quieter/database/schema";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

import {
  drainMailDomainCleanup,
  syncMailDomainNow,
} from "../src/mail-domain/cleanup";
import { requestMailDomainCleanup } from "../src/mail-domain/cleanup-queue";
import { createMailDomainDnsRecords } from "../src/mail-domain/records";
import { verifyMailDomainSetup } from "../src/mail-domain/verification";
import { getDomainCleanupTrigger } from "./billing-totals";
import { createTableStatements } from "./table-fixtures";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

type Command = {
  input: {
    EmailIdentity?: string;
    Rule?: { Name: string; Recipients: string[] };
    RuleName?: string;
  };
  kind: string;
};

const fixture = vi.hoisted(() => ({
  database: vi.fn<() => PostgresJsDatabase>(),
  send: vi.fn<(command: Command) => Promise<unknown>>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- The real driver is supplied after the disposable database starts.
vi.mock("@quieter/database/client", () => ({
  get db() {
    return fixture.database();
  },
}));
vi.mock(import("@quieter/env/server"), async (importActual) => {
  const actual = await importActual();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      AWS_REGION: "eu-central-1",
      MAIL_BUCKET: "bucket",
      MAIL_RECEIPT_ROLE_ARN: "role",
      MAIL_RECEIPT_RULE_SET_NAME: "rules",
      MAIL_RECEIPT_TOPIC_ARN: "topic",
      QUIETER_DEPLOYMENT_ENV: "production" as const,
    },
  };
});
/** The client and its commands only have to carry what the provider needs. */
const createProviderModule = vi.hoisted(
  () => (names: string[]) =>
    Object.fromEntries(
      names.map((name) => [
        name,
        class {
          input: unknown;
          kind = name.replace(/Command$/u, "");
          send = fixture.send;
          constructor(input: unknown) {
            this.input = input;
          }
        },
      ])
    )
);
// oxlint-disable-next-line vitest/prefer-import-in-mock -- A fake provider keeps the rules in memory.
vi.mock("@aws-sdk/client-ses", () =>
  createProviderModule([
    "SESClient",
    "CreateReceiptRuleCommand",
    "CreateReceiptRuleSetCommand",
    "DeleteReceiptRuleCommand",
    "DescribeActiveReceiptRuleSetCommand",
    "SetActiveReceiptRuleSetCommand",
    "UpdateReceiptRuleCommand",
  ])
);
// oxlint-disable-next-line vitest/prefer-import-in-mock -- A fake provider keeps the identities in memory.
vi.mock("@aws-sdk/client-sesv2", () =>
  createProviderModule([
    "SESv2Client",
    "DeleteEmailIdentityCommand",
    "GetEmailIdentityCommand",
  ])
);
// oxlint-disable-next-line vitest/prefer-import-in-mock -- Every record of a test domain resolves.
vi.mock("node:dns/promises", () => ({
  resolveCname: async (name: string) =>
    await Promise.resolve([`${name.split(".")[0]}.dkim.amazonses.com`]),
  resolveMx: async (name: string) =>
    await Promise.resolve([
      {
        exchange: name.startsWith("bounce.")
          ? "feedback-smtp.eu-central-1.amazonses.com"
          : "inbound-smtp.eu-central-1.amazonaws.com",
        priority: 10,
      },
    ]),
  resolveTxt: async (name: string) =>
    await Promise.resolve([
      [
        name.startsWith("_quieter-verify.")
          ? "quieter-domain-verification=token"
          : "v=spf1 include:amazonses.com -all",
      ],
    ]),
}));

/** What the provider holds. */
const rules = new Map<string, string[]>();
const removedIdentities: string[] = [];
let refuse: (command: Command) => boolean = () => false;

const fail = (name: string) => Object.assign(new Error(name), { name });

const runProvider = async (command: Command) => {
  await Promise.resolve();
  if (refuse(command)) {
    throw fail("ServiceUnavailable");
  }
  if (command.kind === "DeleteReceiptRule") {
    rules.delete(String(command.input.RuleName));
  }
  if (command.kind === "DeleteEmailIdentity") {
    removedIdentities.push(String(command.input.EmailIdentity));
  }
  if (command.kind === "GetEmailIdentity") {
    return {
      DkimAttributes: { Status: "SUCCESS" },
      MailFromAttributes: { MailFromDomainStatus: "SUCCESS" },
      VerifiedForSendingStatus: true,
    };
  }
  if (
    command.kind === "CreateReceiptRule" ||
    command.kind === "UpdateReceiptRule"
  ) {
    const { Name = "", Recipients = [] } = command.input.Rule ?? {};
    if (Recipients.length === 0 || Recipients.length > 100) {
      throw new Error(`A rule was written with ${Recipients.length} domains.`);
    }
    if (rules.has(Name) !== (command.kind === "UpdateReceiptRule")) {
      throw fail(
        rules.has(Name) ? "AlreadyExistsException" : "RuleDoesNotExistException"
      );
    }
    rules.set(Name, [...Recipients]);
  }
  return {};
};

const accepted = () => [...rules.values()].flat().toSorted();

let database: Awaited<ReturnType<typeof createTestPostgres>>;

const addDomains = async (domains: string[], team = "team") => {
  await database.client`
    INSERT INTO "mailDomain" ("id", "organizationId", "domain", "mode", "status", "ownershipVerifiedAt", "requiredDnsRecords")
    SELECT ${team} || domain, ${team}, domain, 'send_and_receive', 'verified', now(), '[]'
    FROM unnest(${domains}::text[]) domain`;
};
const queue = async (domains: string[]) => {
  await database.database.transaction(async (transaction) => {
    await requestMailDomainCleanup(domains, transaction);
  });
};
const setPaused = async (team: string, paused: boolean) => {
  await database.client`DELETE FROM "inboundMailPause" WHERE "organizationId" = ${team}`;
  if (paused) {
    await database.client`
      INSERT INTO "inboundMailPause" ("organizationId", "reason", "pausedAt") VALUES (${team}, 'ended_plan', now())`;
  }
};
const check = async () =>
  await verifyMailDomainSetup({ domainId: "new", organizationId: "team" });
const makeRetriesDue = async () => {
  await database.client`UPDATE "mailDomainCleanup" SET "notBefore" = now() - interval '1 minute'`;
};
const readQueued = async () => {
  const rows = await database.client<{ domain: string }[]>`
    SELECT "domain" FROM "mailDomainCleanup" ORDER BY 1`;
  return rows.map(({ domain }) => domain);
};
const names = (prefix: string, amount: number) =>
  Array.from(
    { length: amount },
    (_, index) => `${prefix}${String(index).padStart(3, "0")}.example`
  );

describe.skipIf(!canRunTestPostgres())("routes for incoming mail", () => {
  beforeAll(async () => {
    database = await createTestPostgres(
      "held_send_test",
      `${createTableStatements([
        inboundMailPause,
        mailDomain,
        mailDomainCleanup,
        mailReceiptRoute,
      ])}\n${getDomainCleanupTrigger()}`
    );
    await database.client`ALTER DATABASE held_send_test SET timezone TO 'UTC'`;
    fixture.database.mockReturnValue(database.database);
  }, 60_000);

  beforeEach(async () => {
    await database.client`
      TRUNCATE "inboundMailPause", "mailDomain", "mailDomainCleanup", "mailReceiptRoute"`;
    rules.clear();
    removedIdentities.length = 0;
    refuse = () => false;
    fixture.send.mockReset().mockImplementation(runProvider);
  });

  afterAll(async () => {
    await database.dispose();
  });

  test("many domains share few rules", async () => {
    const domains = names("d", 250);
    await addDomains(domains);
    await queue(domains);

    await drainMailDomainCleanup();

    expect(accepted()).toStrictEqual(domains);
    expect(rules.size).toBe(3);
    await expect(readQueued()).resolves.toStrictEqual([]);
  });

  test("a stopped team leaves the shared rule and returns to it", async () => {
    await addDomains(["a.example"], "first");
    await addDomains(["b.example"], "second");
    await queue(["a.example", "b.example"]);
    await drainMailDomainCleanup();

    await setPaused("first", true);
    await queue(["a.example"]);
    await drainMailDomainCleanup();
    expect(accepted()).toStrictEqual(["b.example"]);

    await setPaused("first", false);
    await queue(["a.example"]);
    await drainMailDomainCleanup();
    expect(accepted()).toStrictEqual(["a.example", "b.example"]);
    expect(rules.size).toBe(1);
    expect(removedIdentities).toStrictEqual([]);
  });

  test("removing the last domain removes its rule and its identity", async () => {
    await addDomains(["a.example"]);
    await queue(["a.example"]);
    await drainMailDomainCleanup();

    await database.client`DELETE FROM "mailDomain"`;
    await syncMailDomainNow("a.example");

    expect(rules.size).toBe(0);
    expect(removedIdentities).toStrictEqual(["a.example"]);
  });

  test("a domain that another team is setting up keeps its identity", async () => {
    await addDomains(["a.example"], "owner");
    await queue(["a.example"]);
    await drainMailDomainCleanup();
    await database.client`
      INSERT INTO "mailDomain" ("id", "organizationId", "domain", "mode", "status")
      VALUES ('claim', 'other', 'a.example', 'send_and_receive', 'pending_dns')`;

    await database.client`DELETE FROM "mailDomain" WHERE "organizationId" = 'owner'`;
    await syncMailDomainNow("a.example");

    expect(accepted()).toStrictEqual([]);
    expect(removedIdentities).toStrictEqual([]);
    await expect(readQueued()).resolves.toStrictEqual([]);
  });

  test("a refused change is repeated and does not hold up other rules", async () => {
    const domains = names("d", 101);
    await addDomains(domains);
    await queue(domains);
    await drainMailDomainCleanup();
    const [first, last] = ["d000.example", "d100.example"];
    await database.client`DELETE FROM "mailDomain" WHERE "domain" IN (${first}, ${last})`;
    refuse = ({ input }) =>
      input.Rule?.Recipients.includes("d001.example") === true;

    await expect(drainMailDomainCleanup()).rejects.toThrow("domains: 1.");
    expect(accepted()).toStrictEqual(domains.slice(0, -1));
    await expect(readQueued()).resolves.toStrictEqual([first]);

    refuse = () => false;
    await makeRetriesDue();
    await drainMailDomainCleanup();
    expect(accepted()).toStrictEqual(domains.slice(1, -1));
    expect(removedIdentities.toSorted()).toStrictEqual([first, last]);
  });

  test("changes at the same time do not lose a domain", async () => {
    const domains = names("d", 30);
    await addDomains(domains);
    await queue(domains);

    await Promise.all([
      drainMailDomainCleanup(),
      ...domains.slice(0, 5).map(syncMailDomainNow),
    ]);
    await drainMailDomainCleanup();

    expect(accepted()).toStrictEqual(domains);
    expect(rules.size).toBe(1);
  });

  test("a rule from before the shared ones is replaced", async () => {
    await addDomains(["old.example"]);
    await queue(["old.example"]);
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256").update("old.example").digest("hex");
    rules.set(`quieter-old-example-${hash.slice(0, 12)}`, ["old.example"]);
    const isSharedRuleGone = () =>
      ![...rules.keys()].some((name) => name.startsWith("quieter-domains-"));
    let refusedMail = false;
    fixture.send.mockImplementation(async (command) => {
      const result = await runProvider(command);
      refusedMail ||= isSharedRuleGone() && accepted().length === 0;
      return result;
    });
    refuse = ({ kind }) => kind === "DeleteReceiptRule";

    await expect(drainMailDomainCleanup()).rejects.toThrow("domains: 1.");
    refuse = () => false;
    await makeRetriesDue();
    await drainMailDomainCleanup();

    expect(accepted()).toStrictEqual(["old.example"]);
    expect(refusedMail).toBeFalsy();
  });

  test("checking a new domain turns on its mail, unless its team is stopped", async () => {
    await database.client`
      INSERT INTO "mailDomain" ("id", "organizationId", "domain", "mode", "status", "mailFromDomain", "requiredDnsRecords")
      VALUES ('new', 'team', 'new.example', 'send_and_receive', 'pending_dns', 'bounce.new.example', ${JSON.stringify(
        createMailDomainDnsRecords({
          dkimTokens: ["one"],
          domain: "new.example",
          mode: "send_and_receive",
          ownershipToken: "token",
          region: "eu-central-1",
        })
      )}::text::jsonb)`;
    await setPaused("team", true);
    await expect(check()).resolves.not.toMatchObject({
      inboundStatus: "verified",
    });
    expect(accepted()).toStrictEqual([]);

    await setPaused("team", false);
    refuse = ({ kind }) => kind === "CreateReceiptRule";
    await expect(check()).resolves.toMatchObject({
      inboundStatus: "failed",
      ownershipVerified: true,
    });

    refuse = () => false;
    await expect(check()).resolves.toMatchObject({
      inboundStatus: "verified",
      status: "verified",
    });
    expect(accepted()).toStrictEqual(["new.example"]);
  });
});
