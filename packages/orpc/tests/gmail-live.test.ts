import { readFile } from "node:fs/promises";

import { hasDeploymentAccess } from "@quieter/auth/deployment-access";
import {
  aiMemoryMailboxState,
  aiMemoryScopeConfig,
  connectorCredential,
  gmailAutoLabelEvent,
  gmailCapturedMessage,
  gmailCaptureState,
  gmailComposeOperation,
  gmailCredential,
  gmailMessageWork,
  gmailWatchState,
  mailbox,
  mailboxAgentEffect,
  mailboxAgentRevision,
  mailboxAgentRun,
  mailboxAutomationSettings,
  mailboxChangeHead,
  mailboxChangeJournal,
  mailboxVerificationCode,
  mailMessageImportance,
  mailReminder,
  mailReminderJob,
  mailReminderPreference,
  mailReminderSuggestion,
  mailSnooze,
  member,
  organizationMailboxPreferences,
  scheduledMailSend,
  semanticIndexRequest,
  stagingAccess,
  teamEnvironment,
  user,
  userAiContextEvent,
  platformAdmin,
} from "@quieter/database/schema";
import { configureServerEnv } from "@quieter/env/server";
import { sendRawMessage } from "@quieter/gmail";
import type {
  getGmailProfile,
  listGmailCaptureHistoryPage,
  listGmailMessageIds,
} from "@quieter/gmail";
import { signMailPayload } from "@quieter/mail/updates";
import { getTableConfig } from "drizzle-orm/pg-core";
import type { PgTable } from "drizzle-orm/pg-core";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { z, ZodError } from "zod";

import { listMissingMailMemoryMailboxes } from "../src/ai-memory-capture";
import { toCalendarEvent, toCalendarSummary } from "../src/calendar/google";
import {
  encryptConnectorSecret,
  LINEAR_SCOPES,
  runAuthorizedConnector,
} from "../src/connectors/runtime";
import {
  moveGmailLive,
  readGmailLive,
  withGmailLive,
  withGmailLiveReadEffect,
} from "../src/gmail-live";
import { startEpoch } from "../src/gmail-live/arrivals";
import {
  databaseAuthority,
  decideHolder,
  PERMIT_MS,
} from "../src/gmail-live/authority";
import {
  answerGmailLiveCall,
  productionAuthority,
} from "../src/gmail-live/remote";
import {
  assertGmailAccessAllowed,
  encryptSecret,
} from "../src/gmail-mailbox-access";
import {
  maintainGmailPubSubMailbox,
  willNeedGmailFreshDiscovery,
} from "../src/gmail-sync/service";
import { discoverFreshGmailMessages } from "../src/gmail-sync/work";
import { writeGmailCapturedMessage } from "../src/mail-capture";
import type { processGmailMailCapture } from "../src/mail-capture";
import { backfillMissingMailImportanceWork } from "../src/mail-importance";
import type { publishMailUpdate } from "../src/mail-updates";
import { queriesMailOperations } from "../src/mail/queries";
import { getGmailMailboxAutomationWake } from "../src/mailbox/automation-readiness";
import { processGmailMailboxAutomation } from "../src/mailbox/gmail-automation";
import { checkedMcpEndpoint } from "../src/mcp-events/transport";
import { getReminderSuggestion } from "../src/reminders/suggestions";
import { canRunTestPostgres, createTestPostgres } from "./test-postgres";

let postgres: Awaited<ReturnType<typeof createTestPostgres>>;
vi.mock(import("@quieter/database/client"), async (original) => ({
  ...(await original()),
  get db() {
    return postgres.database;
  },
}));
const gmail = vi.hoisted(() => ({
  history: vi.fn<typeof listGmailCaptureHistoryPage>(),
  profile: vi.fn<typeof getGmailProfile>(),
  search: vi.fn<typeof listGmailMessageIds>(),
}));
vi.mock(import("@quieter/gmail"), async (original) => ({
  ...(await original()),
  getGmailProfile: gmail.profile,
  listGmailCaptureHistoryPage: gmail.history,
  listGmailMessageIds: gmail.search,
}));
vi.mock(import("../src/mail-capture"), async (original) => ({
  ...(await original()),
  processGmailMailCapture: vi
    .fn<typeof processGmailMailCapture>()
    .mockResolvedValue({ busy: false, needsContinuation: false }),
}));
vi.mock(import("../src/mail-updates"), async (original) => ({
  ...(await original()),
  publishMailUpdate: vi.fn<typeof publishMailUpdate>().mockResolvedValue(),
}));

const fixtureTables = [
  user,
  teamEnvironment,
  stagingAccess,
  platformAdmin,
  mailbox,
  gmailCredential,
  gmailWatchState,
  gmailMessageWork,
  gmailAutoLabelEvent,
  mailboxVerificationCode,
  gmailCapturedMessage,
  gmailCaptureState,
  mailboxAgentRun,
  mailboxAgentEffect,
  mailboxAgentRevision,
  mailReminderSuggestion,
  mailMessageImportance,
  mailReminder,
  mailReminderJob,
  mailReminderPreference,
  mailSnooze,
  scheduledMailSend,
  gmailComposeOperation,
  mailboxChangeHead,
  mailboxChangeJournal,
  mailboxAutomationSettings,
  member,
  organizationMailboxPreferences,
  connectorCredential,
  aiMemoryMailboxState,
  aiMemoryScopeConfig,
  semanticIndexRequest,
  userAiContextEvent,
];

// Use real column names and types for the surrounding tables. The migration
// supplies the live tables, constraints and new watch columns under test.
const fixtureTable = (table: PgTable) => {
  const { columns, name } = getTableConfig(table);
  const fields = columns
    .filter(
      (column) => table !== gmailWatchState || !column.name.startsWith("live")
    )
    .map(
      (column) =>
        `"${column.name}" ${column.getSQLType()}${column.primary ? " primary key" : ""}`
    );
  return `create table "${name}" (${fields.join(", ")});`;
};

const production = databaseAuthority("production");
const staging = databaseAuthority("staging");
const subject = "123456789012345678901";
const mailboxId = "mailbox-1";
const userId = "user-1";
const owner = { mailboxId, userId };
const secret = "local-test-live-secret";
const url = "https://dispatch.example.test/gmail/live";
const permit = () => ({ permitId: crypto.randomUUID(), subject });
const move = async (to: "production" | "staging") =>
  await production.move({ subject, to });
const configure = (here: "production" | "staging") => {
  configureServerEnv({
    CONNECTOR_TOKEN_ENCRYPTION_KEY: "test-connector-key",
    GMAIL_TOKEN_ENCRYPTION_KEY: "test-gmail-key",
    QUIETER_DEPLOYMENT_ENV: here,
    QUIETER_GMAIL_LIVE_SECRET: secret,
    QUIETER_GMAIL_LIVE_URL: url,
  });
};

const connect = async (role: "operator" | "customer" = "operator") => {
  const sql = postgres.client;
  await sql`insert into mailbox (id, provider, "ownerUserId", status) values (${mailboxId}, 'gmail', ${userId}, 'connected')`;
  await sql`insert into "gmailCredential" ("mailboxId", "googleSubject", "encryptedAccessToken", "accessTokenExpiresAt")
    values (${mailboxId}, ${subject}, ${encryptSecret("local-token")}, now() + interval '1 day')`;
  if (role === "operator") {
    await sql`insert into "platformAdmin" ("userId", "grantedAt") values (${userId}, now() - interval '1 hour')`;
  }
};

const connectStaging = async () => {
  configure("staging");
  await connect("customer");
  await postgres.client`insert into "user" (id,email,"emailVerified") values (${userId},'approved@example.test',true)`;
  await postgres.client`insert into "stagingAccess" (email) values ('approved@example.test')`;
};

describe("Gmail live ownership", () => {
  test.each([
    ["customer", null, "production"],
    ["customer", "production", "production"],
    ["customer", "staging", "production"],
    ["operator", null, "production"],
    ["operator", "production", "production"],
    ["operator", "staging", "staging"],
    ["none", null, "staging"],
    ["none", "production", "staging"],
    ["none", "staging", "staging"],
  ] as const)(
    "%s with stored holder %s resolves to %s",
    (role, stored, expected) => {
      expect(decideHolder(role, stored)).toBe(expected);
    }
  );
});

describe.skipIf(!canRunTestPostgres())("Gmail live handoff", () => {
  beforeAll(async () => {
    const migration = await readFile(
      new URL(
        "../../database/drizzle/20261225234308_eager_norrin_radd/migration.sql",
        import.meta.url
      ),
      "utf8"
    );
    postgres = await createTestPostgres(
      "quieter_mail_api_fixture",
      `
      create type mailbox_everyone_role as enum ('reader', 'responder');
      ${fixtureTables.map(fixtureTable).join("\n")}
      ${migration}
      create unique index on "gmailCredential" ("googleSubject");
      create unique index on "gmailMessageWork" ("mailboxId", "gmailMessageId");
      create unique index on "mailReminderSuggestion" ("userId", "mailboxId", "messageId");
      create unique index on "gmailCapturedMessage" ("mailboxId", "messageId");
      create unique index on "mailMessageImportance" ("mailboxId", "messageId");
      create table "managedMailMessage" ("mailboxId" text, id text, direction text);
      create function gmail_capture_html_digest(jsonb, jsonb) returns text language sql as
        $$ select $1->>'bodyHtml' $$;
      create table wakes (payload jsonb);
      create function enqueue_mail_dispatch_event(payload jsonb) returns boolean language sql as
        $$ insert into wakes values ($1) returning true $$;
    `
    );
  }, 30_000);

  beforeEach(async () => {
    configure("production");
    vi.clearAllMocks();
    gmail.profile.mockResolvedValue({
      emailAddress: "mailbox@example.test",
      historyId: "100",
    });
    await postgres.client.unsafe(
      `truncate "gmailLive", "gmailLivePermit", wakes, ${fixtureTables.map((t) => `"${getTableConfig(t).name}"`).join(", ")}`
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    configureServerEnv({});
  });

  afterAll(async () => {
    await postgres?.dispose();
  });

  test("polling an untouched operator does not create live state", async () => {
    await connect();
    await expect(production.read({ subject })).resolves.toStrictEqual({
      canMove: true,
      epoch: 0,
      finishingBy: null,
      holder: "production",
    });
    await expect(
      postgres.client`select * from "gmailLive"`
    ).resolves.toHaveLength(0);
  });

  test("racing first admission and move never admit both sides", async () => {
    await connect();
    const first = permit();
    const [entry, moved] = await Promise.all([
      production.enter(first),
      move("staging"),
    ]);
    expect(moved.holder).toBe("staging");
    const next = await staging.enter(permit());
    expect([entry.kind, next.kind]).toStrictEqual(
      entry.kind === "granted"
        ? ["granted", "waiting"]
        : ["elsewhere", "granted"]
    );
    await production.leave(first);
    await expect(staging.enter(permit())).resolves.toStrictEqual({
      epoch: 1,
      kind: "granted",
    });
  });

  test("a round trip drains previous production work, including after an idempotent move", async () => {
    await connect();
    const first = permit();
    await expect(production.enter(first)).resolves.toStrictEqual({
      epoch: 0,
      kind: "granted",
    });
    const moved = await move("staging");
    expect(moved.finishingBy).not.toBeNull();
    await expect(staging.enter(permit())).resolves.toMatchObject({
      kind: "waiting",
    });
    await move("production");
    await move("production");
    await staging.leave(first);
    await expect(production.enter(permit())).resolves.toMatchObject({
      kind: "waiting",
    });
    await production.leave(first);
    await expect(production.enter(permit())).resolves.toStrictEqual({
      epoch: 2,
      kind: "granted",
    });
    await expect(
      postgres.client`select payload from wakes`
    ).resolves.toMatchObject([
      { payload: { kind: "gmail", mailboxId, tasks: ["sync"] } },
    ]);
  });

  test("untouched customers need no live records and cannot be moved", async () => {
    await connect("customer");
    await expect(production.enter(permit())).resolves.toStrictEqual({
      kind: "untracked",
    });
    await expect(staging.enter(permit())).resolves.toStrictEqual({
      kind: "elsewhere",
    });
    await expect(readGmailLive(owner)).resolves.toBeNull();
    await expect(
      moveGmailLive({ ...owner, to: "production" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(postgres.client`select * from wakes`).resolves.toHaveLength(0);
    await expect(move("staging")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      postgres.client`select * from "gmailLive"`
    ).resolves.toHaveLength(0);
    await expect(
      postgres.client`select * from "gmailLivePermit"`
    ).resolves.toHaveLength(0);
  });

  test("connecting a customer reclaims production and drains an active staging permit", async () => {
    const active = permit();
    await expect(move("production")).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(staging.enter(active)).resolves.toMatchObject({
      kind: "granted",
    });
    await connect("customer");
    await expect(production.enter(permit())).resolves.toMatchObject({
      kind: "waiting",
    });
    await expect(staging.enter(permit())).resolves.toMatchObject({
      kind: "elsewhere",
    });
    await expect(production.read({ subject })).resolves.toMatchObject({
      canMove: false,
      holder: "production",
    });
    await staging.leave(active);
    await expect(production.enter(permit())).resolves.toStrictEqual({
      epoch: 2,
      kind: "granted",
    });
  });

  test("untracked production disconnect starts staging at epoch 1 so a fresh floor is initialized", async () => {
    await connect("customer");
    await expect(staging.enter(permit())).resolves.toStrictEqual({
      kind: "elsewhere",
    });
    await expect(
      postgres.client`select * from "gmailLive"`
    ).resolves.toHaveLength(0);
    await postgres.client`delete from "gmailCredential"`;
    await postgres.client`delete from mailbox`;
    await expect(staging.read({ subject })).resolves.toStrictEqual({
      canMove: false,
      epoch: 1,
      finishingBy: null,
      holder: "staging",
    });
    await expect(staging.enter(permit())).resolves.toStrictEqual({
      epoch: 1,
      kind: "granted",
    });
  });

  test.each(["enter", "read"] as const)(
    "a signed %s reclaims a staging-only connection for a new production customer and wakes it once",
    async (call) => {
      const active = permit();
      await staging.enter(active);
      await connect("customer");
      const onProductionWake = vi.fn<(id: string) => void>();
      vi.stubGlobal(
        "fetch",
        async (target: RequestInfo | URL, init?: RequestInit) =>
          await answerGmailLiveCall(new Request(target, init), secret, {
            onProductionWake,
          })
      );
      const client = productionAuthority({ secret, url });
      if (call === "enter") {
        await client.enter(permit());
      } else {
        await client.read({ subject });
      }
      const status = await client.read({ subject });
      expect(status).toMatchObject({
        canMove: false,
        epoch: 2,
        holder: "production",
      });
      expect(status.finishingBy).not.toBeNull();
      expect(onProductionWake).toHaveBeenCalledExactlyOnceWith(mailboxId);
    }
  );

  test("staging polls wake a newly acquired epoch until the local watch catches up", async () => {
    await connectStaging();
    const status = {
      canMove: true,
      epoch: 2,
      finishingBy: null,
      holder: "staging",
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json(status))
        .mockResolvedValueOnce(Response.json(status))
    );
    const sql = postgres.client;
    await sql`insert into "gmailWatchState" ("mailboxId","liveEpoch") values (${mailboxId},1)`;
    await expect(readGmailLive(owner)).resolves.toStrictEqual({
      canMove: true,
      finishingBy: null,
      here: "staging",
      holder: "staging",
      kind: "movable",
    });
    await sql`update "gmailWatchState" set "liveEpoch" = 2`;
    await expect(readGmailLive(owner)).resolves.toMatchObject({
      kind: "movable",
    });
    await expect(sql`select payload from wakes`).resolves.toMatchObject([
      { payload: { kind: "gmail", mailboxId, tasks: ["sync"] } },
    ]);
  });

  test("a rejected staging move never wakes the local mailbox", async () => {
    await connectStaging();
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 403 }))
    );
    await expect(
      moveGmailLive({ ...owner, to: "staging" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(postgres.client`select * from wakes`).resolves.toHaveLength(0);
  });

  test("a lost admission response releases the same permit", async () => {
    await connectStaging();
    const requests: { call: string; permitId: string }[] = [];
    vi.stubGlobal(
      "fetch",
      async (target: RequestInfo | URL, init?: RequestInit) => {
        const body = z
          .object({ call: z.string(), permitId: z.uuid() })
          .parse(await new Request(target, init).json());
        requests.push(body);
        if (body.call === "enter") {
          throw new Error("Response lost");
        }
        return Response.json(null);
      }
    );
    const run = vi.fn<() => Promise<void>>();
    await expect(withGmailLive(mailboxId, run)).resolves.toMatchObject({
      kind: "waiting",
    });
    await vi.waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    expect(requests[0].call).toBe("enter");
    expect(requests[1]).toMatchObject({
      call: "leave",
      permitId: requests[0].permitId,
    });
    expect(run).not.toHaveBeenCalled();
  });

  test("revoked staging access releases the holder without settling local work", async () => {
    await connectStaging();
    const sql = postgres.client;
    await sql`delete from "stagingAccess"`;
    await sql`insert into "gmailMessageWork" (id,"mailboxId","gmailMessageId") values ('new',${mailboxId},'new')`;
    const release = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", release);
    await expect(
      withGmailLive(mailboxId, vi.fn<() => Promise<void>>())
    ).resolves.toStrictEqual({ kind: "elsewhere" });
    await vi.waitFor(() => {
      expect(release).toHaveBeenCalledOnce();
    });
    await expect(
      new Request(...release.mock.calls[0]).json()
    ).resolves.toMatchObject({ call: "move", subject, to: "production" });
    await expect(
      sql`select "completedAt" from "gmailMessageWork"`
    ).resolves.toMatchObject([{ completedAt: null }]);
  });

  test("a newly granted admin drains previously untracked production work", async () => {
    await connect("customer");
    const grantedAt = new Date();
    await postgres.client`insert into "platformAdmin" ("userId","grantedAt") values (${userId}, ${grantedAt})`;
    const moved = await move("staging");
    expect(moved.finishingBy).toBe(
      new Date(grantedAt.getTime() + PERMIT_MS).toISOString()
    );
    await expect(staging.enter(permit())).resolves.toMatchObject({
      kind: "waiting",
    });
    await postgres.client`update "platformAdmin" set "grantedAt" = now() - interval '17 minutes'`;
    await expect(staging.enter(permit())).resolves.toMatchObject({
      kind: "granted",
    });
  });

  test("production resumes without staging once an abandoned permit expires", async () => {
    await connect();
    await move("staging");
    await staging.enter(permit());
    await move("production");
    await expect(production.enter(permit())).resolves.toMatchObject({
      kind: "waiting",
    });
    await postgres.client`update "gmailLivePermit" set "expiresAt" = now() - interval '1 second'`;
    await expect(production.enter(permit())).resolves.toStrictEqual({
      epoch: 2,
      kind: "granted",
    });
    await expect(
      postgres.client`select * from "gmailLivePermit" where environment = 'staging'`
    ).resolves.toHaveLength(0);
  });

  test("owner-only moves work both ways, wake locally, and clean up permits on failure", async () => {
    await connect();
    await expect(
      moveGmailLive({ ...owner, to: "staging", userId: "other" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await postgres.client`insert into "platformAdmin" ("userId", "grantedAt") values ('other', now())`;
    await expect(
      moveGmailLive({ ...owner, to: "staging", userId: "other" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await moveGmailLive({ ...owner, to: "staging" });
    await postgres.client`insert into "gmailMessageWork" (id,"mailboxId","gmailMessageId") values ('queued-elsewhere',${mailboxId},'queued-elsewhere')`;
    const run = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("work failed"));
    await expect(withGmailLive(mailboxId, run)).resolves.toStrictEqual({
      kind: "elsewhere",
    });
    expect(run).not.toHaveBeenCalled();
    await expect(
      postgres.client`select "gmailMessageId" from "gmailMessageWork" where "completedAt" is not null`
    ).resolves.toHaveLength(0);
    await moveGmailLive({ ...owner, to: "production" });
    await expect(
      postgres.client`select * from wakes where payload ? 'dueAt'`
    ).resolves.toHaveLength(0);
    await expect(
      postgres.client`select payload from wakes where payload->>'mailboxId' = ${mailboxId}`
    ).resolves.toContainEqual({
      payload: { kind: "gmail", mailboxId, tasks: ["sync"] },
    });
    await expect(withGmailLive(mailboxId, run)).rejects.toThrow("work failed");
    await expect(
      postgres.client`select * from "gmailLivePermit"`
    ).resolves.toHaveLength(0);
  });

  test("read effects do not initialize an epoch and never fail the read", async () => {
    await connect();
    await move("staging");
    await move("production");
    const run = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("capture failed"));
    await expect(
      withGmailLiveReadEffect(mailboxId, run)
    ).resolves.toBeUndefined();
    expect(run).toHaveBeenCalledOnce();
    expect(gmail.profile).not.toHaveBeenCalled();
    await expect(
      postgres.client`select * from "gmailLivePermit"`
    ).resolves.toHaveLength(0);
    await expect(
      postgres.client`select * from "gmailWatchState"`
    ).resolves.toHaveLength(0);
  });

  test("starting an epoch skips effect-free automatic runs including orphaned leases and preserves effects and manual runs", async () => {
    await connect();
    const sql = postgres.client;
    await sql`insert into "mailboxAgentRun" (id, "mailboxId", "triggerKind", status, "leaseToken", "leaseExpiresAt", "updatedAt") values
      ('orphaned',${mailboxId},'mail_received','running','tok-1',now() + interval '1 minute',now() - interval '2 hours'),
      ('effect',${mailboxId},'mail_received','running','tok-2',now() - interval '1 minute',now()),
      ('expired',${mailboxId},'quick_received','running','tok-3',now() - interval '1 minute',now()),
      ('manual',${mailboxId},'manual','running','tok-4',now() - interval '1 minute',now()),
      ('recent',${mailboxId},'mail_received','running',null,null,now()),
      ('stale',${mailboxId},'mail_received','running',null,null,now() - interval '2 hours')`;
    await sql`insert into "mailboxAgentEffect" (id,"mailboxId","runId") values ('sent',${mailboxId},'effect')`;
    await startEpoch({ epoch: 1, mailboxId, ownerUserId: userId });
    await expect(
      sql`select id, status, "leaseToken" from "mailboxAgentRun" order by id`
    ).resolves.toMatchObject([
      { id: "effect", leaseToken: "tok-2", status: "running" },
      { id: "expired", leaseToken: null, status: "skipped" },
      { id: "manual", leaseToken: "tok-4", status: "running" },
      { id: "orphaned", leaseToken: null, status: "skipped" },
      { id: "recent", leaseToken: null, status: "skipped" },
      { id: "stale", leaseToken: null, status: "skipped" },
    ]);
  });

  test("starting an epoch settles all prior arrivals including orphaned leases and preserves user work", async () => {
    await connect();
    const sql = postgres.client;
    await sql`insert into "gmailWatchState" ("mailboxId", "historyId", "historyPageToken", "watchRenewedAt", "recoveryAfter") values (${mailboxId}, '40', 'old', now(), now())`;
    await sql`insert into "gmailMessageWork" (id,"mailboxId","gmailMessageId","leaseToken","leaseUntil","lastError") values
      ('stale',${mailboxId}, 'stale', 'tok-stale', now() - interval '1 minute', 'retry'),
      ('orphaned',${mailboxId}, 'orphaned', 'tok-orphaned', now() + interval '1 minute', null)`;
    await sql`insert into "gmailAutoLabelEvent" (id,"mailboxId") values ('label',${mailboxId})`;
    await sql`insert into "mailboxVerificationCode" (id,"mailboxId","leaseToken","leaseUntil") values ('code',${mailboxId},'tok-code',now() + interval '1 minute')`;
    await sql`insert into "mailboxAgentRun" (id, "mailboxId", "triggerKind", status) values
      ('auto',${mailboxId}, 'mail_received', 'queued'), ('running-with-effect',${mailboxId}, 'quick_received', 'running'), ('manual',${mailboxId}, 'manual', 'queued')`;
    await sql`insert into "mailboxAgentEffect" (id,"mailboxId","runId") values ('effect',${mailboxId},'running-with-effect')`;
    await sql`insert into "mailReminderSuggestion" (id,"mailboxId",automatic,status,"leaseToken","leaseUntil") values
      ('auto',${mailboxId},true,'pending','tok-auto',now() + interval '1 minute'),
      ('user',${mailboxId},false,'pending',null,null)`;
    await sql`insert into "mailReminder" (id,"mailboxId",status) values ('user',${mailboxId},'active')`;
    await sql`insert into "mailSnooze" (id,"mailboxId",status) values ('user',${mailboxId},'active')`;
    await sql`insert into "scheduledMailSend" (id,"mailboxId",status) values ('user',${mailboxId},'scheduled')`;
    const start = async (epoch: number) => {
      await startEpoch({ epoch, mailboxId, ownerUserId: userId });
    };
    await start(0);
    expect(gmail.profile).not.toHaveBeenCalled();
    await Promise.all([start(1), start(1)]);
    gmail.profile.mockClear();
    await start(1);
    expect(gmail.profile).not.toHaveBeenCalled();
    await expect(sql`select * from wakes`).resolves.toHaveLength(1);
    await expect(
      sql`select * from "gmailWatchState" where "liveSince" is not null`
    ).resolves.toMatchObject([
      {
        historyId: "100",
        historyPageToken: null,
        liveAfterHistoryId: "100",
        liveEpoch: 1,
        recoveryAfter: null,
        watchRenewedAt: null,
      },
    ]);
    await expect(
      sql`select "gmailMessageId", "leaseToken", "leaseUntil" from "gmailMessageWork" where "completedAt" is not null and "actionsCompletedAt" is not null and "newMailProcessedAt" is not null and "lastError" is null order by "gmailMessageId"`
    ).resolves.toMatchObject([
      { gmailMessageId: "orphaned", leaseToken: null, leaseUntil: null },
      { gmailMessageId: "stale", leaseToken: null, leaseUntil: null },
    ]);
    await expect(
      sql`select * from "gmailAutoLabelEvent" where "appliedAt" is not null and "usageReportedAt" is null`
    ).resolves.toHaveLength(1);
    await expect(
      sql`select "leaseToken", "leaseUntil" from "mailboxVerificationCode" where "processedAt" is not null`
    ).resolves.toMatchObject([{ leaseToken: null, leaseUntil: null }]);
    await expect(
      sql`select id, status from "mailboxAgentRun" order by id`
    ).resolves.toMatchObject([
      { id: "auto", status: "skipped" },
      { id: "manual", status: "queued" },
      { id: "running-with-effect", status: "running" },
    ]);
    await expect(
      sql`select id, status, "leaseToken" from "mailReminderSuggestion" order by id`
    ).resolves.toMatchObject([
      { id: "auto", leaseToken: null, status: "none" },
      { id: "user", leaseToken: null, status: "pending" },
    ]);
    await expect(
      sql`select status from "mailReminder" union all select status from "mailSnooze" union all select status from "scheduledMailSend"`
    ).resolves.toMatchObject([
      { status: "active" },
      { status: "active" },
      { status: "scheduled" },
    ]);
  });

  test("history replay filters the boundary, disables search discovery and floors expired recovery", async () => {
    await connect();
    const sql = postgres.client;
    const since = new Date(Date.now() - 10_000);
    await sql`insert into "gmailWatchState" ("mailboxId","historyId","liveAfterHistoryId","liveSince","watchRetryAt","createdAt","lastReconciledAt","historyPageToken")
      values (${mailboxId},'98','100',${since},now()+interval '1 hour',now()-interval '2 days',now()-interval '1 day','stale')`;
    const sync = async () =>
      await maintainGmailPubSubMailbox({ mailboxId, topicName: "test" });
    await expect(
      willNeedGmailFreshDiscovery({ mailboxId })
    ).resolves.toBeFalsy();
    await expect(
      discoverFreshGmailMessages({ mailboxId })
    ).resolves.toMatchObject({
      ignored: true,
    });
    expect(gmail.search).not.toHaveBeenCalled();
    const history = {
      changes: ["99", "100", "101"].map((id) => ({
        kind: "added" as const,
        messageId: id,
        providerRevision: id,
        threadId: "thread",
      })),
      historyExpired: false,
      historyId: "101",
      lastRecordHistoryId: "101",
      nextPageToken: null,
    };
    gmail.history.mockResolvedValueOnce(history);
    await sync();
    await expect(
      sql`select "gmailMessageId" from "gmailMessageWork" where "triggerActions"`
    ).resolves.toMatchObject([{ gmailMessageId: "101" }]);
    gmail.profile.mockResolvedValueOnce({
      emailAddress: "mailbox@example.test",
      historyId: "200",
    });
    gmail.history.mockResolvedValueOnce({
      ...history,
      changes: [],
      historyExpired: true,
    });
    await sync();
    await expect(
      sql`select "recoveryAfter" from "gmailWatchState"`
    ).resolves.toMatchObject([{ recoveryAfter: since }]);
    gmail.history.mockResolvedValueOnce({
      ...history,
      changes: [],
      historyId: "201",
    });
    gmail.search.mockResolvedValueOnce({
      messageIds: ["recovered"],
      nextPageToken: undefined,
    });
    await sync();
    await expect(
      sql`select "triggerActions" from "gmailMessageWork" where "gmailMessageId" = 'recovered'`
    ).resolves.toMatchObject([{ triggerActions: false }]);
  });

  test("history capture and importance backfill both skip mail from the inactive period", async () => {
    await connect();
    const sql = postgres.client;
    const since = new Date();
    await sql`insert into "gmailWatchState" ("mailboxId","liveSince") values (${mailboxId},${since})`;
    const capture = async (id: string, offset: number) => {
      await writeGmailCapturedMessage({
        mailboxId,
        snapshot: {
          attachments: [],
          bodyHtml: null,
          bodyText: "Message",
          headers: [],
          id,
          internalDate: String(since.getTime() + offset),
          labelIds: ["INBOX"],
          providerRevision: "105",
          threadId: "thread",
          truncation: {
            attachments: false,
            bodyHtml: false,
            bodyText: false,
            headers: false,
          },
        },
        source: "history",
      });
    };
    await capture("inactive", -1000);
    await capture("current", 1000);
    await expect(
      sql`select * from "gmailCapturedMessage"`
    ).resolves.toHaveLength(2);
    await expect(
      backfillMissingMailImportanceWork({ mailboxId })
    ).resolves.toBe(0);
    await expect(
      sql`select "messageId" from "mailMessageImportance"`
    ).resolves.toMatchObject([{ messageId: "current" }]);
  });

  test("fresh search resumes after the handoff window and clamps deferred notifications to liveSince", async () => {
    await connect();
    const liveSince = new Date(Date.now() - 151 * 60_000);
    await postgres.client`insert into "gmailWatchState" ("mailboxId","historyId","liveAfterHistoryId","liveSince") values (${mailboxId},'100','100',${liveSince})`;
    await expect(
      willNeedGmailFreshDiscovery({ mailboxId })
    ).resolves.toBeTruthy();
    await expect(
      discoverFreshGmailMessages({
        mailboxId,
        notificationReceivedAt: liveSince.getTime() - 1000,
      })
    ).resolves.toMatchObject({ ignored: true });
    expect(gmail.search).not.toHaveBeenCalled();
    gmail.search.mockResolvedValueOnce({
      messageIds: ["fresh"],
      nextPageToken: undefined,
    });
    await expect(
      discoverFreshGmailMessages({
        mailboxId,
        notificationReceivedAt: liveSince.getTime() + 60_000,
      })
    ).resolves.toMatchObject({ ignored: false, queued: 1 });
    expect(gmail.search).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        query: `after:${Math.ceil(liveSince.getTime() / 1000)} -in:drafts -in:sent -in:spam -in:trash`,
      })
    );
  });

  test("interactive suggestion reads gate automatic reminders on live ownership while keeping manual suggestions local", async () => {
    await connect();
    await move("staging");
    const sql = postgres.client;
    const dueAt = new Date(Date.now() + 86_400_000).toISOString();
    const autoId = crypto.randomUUID();
    const manualId = crypto.randomUUID();
    await sql`insert into "mailReminderPreference" ("mailboxId","userId", automatic, "suggestionsOptedIn") values (${mailboxId},${userId},true,true)`;
    await sql`insert into "mailReminderSuggestion" (id,"mailboxId","userId","threadId","messageId","timeZone",automatic,status,"availableAt",attempts,result)
      values
        (${autoId},${mailboxId},${userId},'thread','auto-message','UTC',true,'pending',now(),0,${sql.json({ automaticEligible: true, condition: "always", confidence: 0.9, dueAt, reason: "Follow up", title: "Follow up" })}),
        (${manualId},${mailboxId},${userId},'thread','manual-message','UTC',false,'pending',now(),0,${sql.json({ automaticEligible: true, condition: "always", confidence: 0.9, dueAt, reason: "Follow up", title: "Follow up" })})`;
    await expect(
      getReminderSuggestion({
        ...owner,
        messageId: "auto-message",
        threadId: "thread",
        timeZone: "UTC",
      })
    ).resolves.toStrictEqual({ status: "pending", suggestion: null });
    await expect(
      sql`select status from "mailReminderSuggestion" where id = ${autoId}`
    ).resolves.toMatchObject([{ status: "pending" }]);
    await expect(
      getReminderSuggestion({
        ...owner,
        messageId: "manual-message",
        threadId: "thread",
        timeZone: "UTC",
      })
    ).resolves.toMatchObject({
      status: "ready",
      suggestion: { dueAt, status: "suggested" },
    });
    await expect(sql`select * from "mailReminder"`).resolves.toHaveLength(0);

    await move("production");
    const threadSpy = vi
      .spyOn(queriesMailOperations, "getThread")
      .mockResolvedValue({
        messages: [
          { id: "auto-message", labelIds: ["INBOX"], threadId: "thread" },
          { id: "post-switch", labelIds: ["INBOX"], threadId: "thread" },
        ],
        threadId: "thread",
      });
    try {
      // Before startEpoch(2) runs, pre-switch automatic work must stay untouched.
      await expect(
        getReminderSuggestion({
          ...owner,
          messageId: "auto-message",
          threadId: "thread",
          timeZone: "UTC",
        })
      ).resolves.toStrictEqual({ status: "pending", suggestion: null });
      await expect(sql`select * from "mailReminder"`).resolves.toHaveLength(0);

      await startEpoch({ epoch: 2, mailboxId, ownerUserId: userId });
      await expect(
        sql`select status from "mailReminderSuggestion" where id = ${autoId}`
      ).resolves.toMatchObject([{ status: "none" }]);

      const postSwitchId = crypto.randomUUID();
      await sql`insert into "mailReminderSuggestion" (id,"mailboxId","userId","threadId","messageId","timeZone",automatic,status,"availableAt",attempts,result)
        values (${postSwitchId},${mailboxId},${userId},'thread','post-switch','UTC',true,'pending',now(),0,${sql.json({ automaticEligible: true, condition: "always", confidence: 0.9, dueAt, reason: "Follow up", title: "Follow up" })})`;
      await expect(
        getReminderSuggestion({
          ...owner,
          messageId: "post-switch",
          threadId: "thread",
          timeZone: "UTC",
        })
      ).resolves.toMatchObject({
        status: "ready",
        suggestion: { dueAt, status: "accepted" },
      });
    } finally {
      threadSpy.mockRestore();
    }
    await expect(sql`select * from "mailReminder"`).resolves.toHaveLength(1);
  });

  test("missing memory enrollment paginates past skipped mailboxes", async () => {
    const sql = postgres.client;
    await sql`insert into "aiMemoryScopeConfig" (id,"scopeKey","activeLearningEnabled") values ('s-1','user:u-1',true),('s-2','user:u-2',true),('s-3','user:u-3',true)`;
    const base = new Date("2026-12-01T00:00:00.000Z");
    await sql`insert into mailbox (id,provider,"ownerUserId",status,"createdAt") values
      ('mb-1','gmail','u-1','connected',${base}),
      ('mb-2','gmail','u-2','connected',${new Date(base.getTime() + 1000)}),
      ('mb-3','gmail','u-3','connected',${new Date(base.getTime() + 1000)})`;
    const first = await listMissingMailMemoryMailboxes({
      limit: 2,
      provider: "gmail",
    });
    expect(first.map((row) => row.id)).toStrictEqual(["mb-1", "mb-2"]);
    const second = await listMissingMailMemoryMailboxes({
      after: { createdAt: first[1].createdAt, id: first[1].id },
      limit: 2,
      provider: "gmail",
    });
    expect(second.map((row) => row.id)).toStrictEqual(["mb-3"]);
  });

  test("manual-only lanes run manual Actions, existing reminders, and explicit search preparation while skipping automatic memory and suggestions", async () => {
    await connect();
    const sql = postgres.client;
    const future = new Date(Date.now() + 5 * 60_000);
    await sql`insert into "mailboxAgentRun" (id, "mailboxId","triggerKind",status,attempts,"createdAt") values
      ('auto',${mailboxId},'mail_received','queued',2,now()-interval '1 minute'), ('manual',${mailboxId},'manual','queued',2,now())`;
    await sql`insert into "mailReminderSuggestion" (id,"mailboxId",automatic,status,"availableAt") values ('pending',${mailboxId},true,'pending',now())`;
    await sql`insert into "mailReminder" (id, "mailboxId", status, source) values
      ('auto',${mailboxId},'completed','{"kind":"automatic"}'), ('manual',${mailboxId},'completed',null)`;
    await sql`insert into "mailReminderJob" (id,"reminderId",kind,attempts,"availableAt") values
      ('automatic','auto','evaluate',0,now()-interval '1 minute'), ('user','manual','evaluate',0,now())`;
    await sql`insert into "userAiContextEvent" (id,"mailboxId",metadata,"updatedAt") values
      ('mem-event',${mailboxId},${sql.json({ memoryScope: "user" })},now()-interval '1 hour')`;
    await sql`insert into "aiMemoryMailboxState" ("mailboxId","userId",status,"updatedAt") values
      (${mailboxId},${userId},'pending',now()-interval '1 hour')`;
    await sql`insert into "semanticIndexRequest" ("userId","mailboxId",kind,"preparationPayer","availableAt","requestedAt") values
      (${userId},${mailboxId},'memory',null,now()-interval '1 minute',now()-interval '1 minute'),
      (${userId},${mailboxId},'mail','personal',${future},${future})`;
    for (const kind of ["actions", "reminders"] as const) {
      await expect(
        processGmailMailboxAutomation({
          kind,
          mailboxId,
          manualOnly: true,
        })
      ).resolves.toStrictEqual({ nextWakeAt: null });
    }
    await expect(
      getGmailMailboxAutomationWake({
        kind: "memory",
        mailboxId,
        manualOnly: true,
      })
    ).resolves.toStrictEqual({ nextWakeAt: future.getTime() });
    await expect(
      processGmailMailboxAutomation({
        kind: "memory",
        mailboxId,
        manualOnly: true,
      })
    ).resolves.toStrictEqual({ nextWakeAt: future.getTime() });
    await expect(
      sql`select "mergedAt", "skippedAt" from "userAiContextEvent" where id = 'mem-event'`
    ).resolves.toMatchObject([{ mergedAt: null, skippedAt: null }]);
    await expect(
      sql`select status from "aiMemoryMailboxState" where "mailboxId" = ${mailboxId}`
    ).resolves.toMatchObject([{ status: "pending" }]);
    await expect(
      sql`select id, status from "mailboxAgentRun" order by id`
    ).resolves.toMatchObject([
      { id: "auto", status: "queued" },
      { id: "manual", status: "needs_attention" },
    ]);
    await expect(
      sql`select id from "mailReminderJob" where "completedAt" is not null order by id`
    ).resolves.toMatchObject([{ id: "automatic" }, { id: "user" }]);
    await expect(
      sql`select status from "mailReminderSuggestion"`
    ).resolves.toMatchObject([{ status: "pending" }]);
  });

  test("signed calls enforce purpose, timing, size and staging privileges without disclosing production metadata", async () => {
    await connect("customer");
    const request = async (
      change: Record<string, unknown> = {},
      key = secret
    ) => {
      const body = JSON.stringify({
        call: "read",
        expiresAt: Date.now() + 20_000,
        purpose: "gmail-live",
        subject,
        ...change,
      });
      return new Request(url, {
        body,
        headers: { "x-mail-signature": await signMailPayload(body, key) },
        method: "POST",
      });
    };
    const runWithDb = vi.fn<
      (run: () => Promise<Response>) => Promise<Response>
    >(async (run) => await run());
    const call = async (change?: Record<string, unknown>) =>
      await answerGmailLiveCall(await request(change), secret, { runWithDb });
    await expect(
      answerGmailLiveCall(new Request(url), secret, { runWithDb })
    ).resolves.toMatchObject({ status: 405 });
    await expect(
      answerGmailLiveCall(await request(), "")
    ).resolves.toMatchObject({ status: 503 });
    await expect(
      answerGmailLiveCall(await request({}, "invalid"), secret, { runWithDb })
    ).resolves.toMatchObject({ status: 401 });
    await expect(
      call({ purpose: "mail-dispatch-event" })
    ).resolves.toMatchObject({ status: 400 });
    await expect(call({ expiresAt: Date.now() - 1 })).resolves.toMatchObject({
      status: 400,
    });
    await expect(
      call({ expiresAt: Date.now() + 60_000 })
    ).resolves.toMatchObject({ status: 400 });
    await expect(call({ caller: "production" })).resolves.toMatchObject({
      status: 400,
    });
    await expect(call({ subject: "x".repeat(4097) })).resolves.toMatchObject({
      status: 413,
    });
    expect(runWithDb).not.toHaveBeenCalled();
    await expect(call({ call: "move", to: "staging" })).resolves.toMatchObject({
      status: 403,
    });
    const result = await call();
    expect(result.status).toBe(200);
    await expect(result.json()).resolves.toStrictEqual({
      canMove: false,
      epoch: 0,
      finishingBy: null,
      holder: "production",
    });
    const denied = await call({ call: "enter", permitId: crypto.randomUUID() });
    await expect(denied.json()).resolves.toStrictEqual({ kind: "elsewhere" });
    configure("staging");
    await expect(call()).resolves.toMatchObject({ status: 503 });
  });

  test("the signed client can move in both directions and rejects malformed grants", async () => {
    await connect();
    const client = productionAuthority({ secret, url });
    const onProductionWake = vi.fn<(id: string) => void>();
    vi.stubGlobal(
      "fetch",
      async (target: RequestInfo | URL, init?: RequestInit) =>
        await answerGmailLiveCall(new Request(target, init), secret, {
          onProductionWake,
        })
    );
    await expect(
      client.move({ subject, to: "staging" })
    ).resolves.toMatchObject({ holder: "staging" });
    const active = permit();
    await expect(client.enter(active)).resolves.toStrictEqual({
      epoch: 1,
      kind: "granted",
    });
    await client.leave(active);
    await expect(
      client.move({ subject, to: "production" })
    ).resolves.toMatchObject({ holder: "production" });
    expect(onProductionWake).toHaveBeenCalledExactlyOnceWith(mailboxId);
    await expect(client.read({ subject })).resolves.toMatchObject({
      finishingBy: null,
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ kind: "untracked" }))
    );
    await expect(client.enter(permit())).rejects.toBeInstanceOf(ZodError);
  });

  test("staging approval gates the user, while arbitrary Gmail and connector accounts, calendars, webhooks and recipients work", async () => {
    configure("staging");
    const sql = postgres.client;
    await sql`insert into "user" (id,email,"emailVerified") values (${userId},'approved@example.test',true), ('other','other@example.test',true)`;
    await sql`insert into "stagingAccess" (email) values ('approved@example.test')`;
    await expect(hasDeploymentAccess(userId)).resolves.toBeTruthy();
    await expect(assertGmailAccessAllowed(userId)).resolves.toBeUndefined();
    await expect(assertGmailAccessAllowed("other")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await sql`insert into "connectorCredential" (id,"userId",provider,"providerAccountId",status,scopes,"encryptedAccessToken")
      values ('linear',${userId},'linear','outside-account','connected',${LINEAR_SCOPES.join(" ")},${encryptConnectorSecret("fixture-token")})`;
    await expect(
      runAuthorizedConnector(
        { mutates: true, provider: "linear", userId },
        async (token) => await Promise.resolve(token)
      )
    ).resolves.toBe("fixture-token");
    const calendar = {
      accessRole: "owner" as const,
      id: "secondary",
      primary: false,
      timeZone: "UTC",
    };
    expect(
      toCalendarSummary({ calendar, connectionId: "calendar" }).access
    ).toBe("owner");
    expect(
      toCalendarEvent({
        calendar,
        connectionId: "calendar",
        event: {
          attendees: [{ email: "external@example.test", self: true }],
          end: { date: "2026-01-02" },
          etag: "version-1",
          id: "meeting",
          start: { date: "2026-01-01" },
        },
      }).permissions.respond
    ).toBeTruthy();
    const signingKey = `whsec_${Buffer.alloc(32, 1).toString("base64")}`;
    expect(
      checkedMcpEndpoint("https://example.com/events", signingKey).url
    ).toBe("https://example.com/events");
    expect(() =>
      checkedMcpEndpoint("https://127.0.0.1/events", signingKey)
    ).toThrow(/public HTTPS/u);
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ id: "sent", threadId: "thread" }));
    vi.stubGlobal("fetch", send);
    await sendRawMessage(
      "test-token",
      Buffer.from("To: recipient@example.com\r\n\r\nHello").toString(
        "base64url"
      )
    );
    expect(send).toHaveBeenCalledOnce();
    await sql`delete from "stagingAccess"`;
    await expect(assertGmailAccessAllowed(userId)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
