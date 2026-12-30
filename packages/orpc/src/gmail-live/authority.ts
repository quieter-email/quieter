import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type {
  DatabaseExecutor,
  DatabaseTransaction,
} from "@quieter/database/client";
import {
  gmailCredential,
  gmailLive,
  gmailLivePermit,
  mailbox,
  platformAdmin,
  teamEnvironment,
} from "@quieter/database/schema";
import { and, eq, gt, lt, lte, max, sql } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";

export const PERMIT_MS = 16 * 60_000;
export const PERMIT_POLL_MS = 10_000;
export const AUTHORITY_RETRY_MS = 60_000;

export type HostedEnvironment = typeof gmailLive.$inferSelect.holder;
type ProductionOwner = "customer" | "none" | "operator";
type Subject = { subject: string };
export type AuthorityStatus = {
  holder: HostedEnvironment;
  finishingBy: string | null;
  canMove: boolean;
  epoch: number;
};
export type Admission =
  | { kind: "untracked" }
  | { kind: "elsewhere" }
  | { kind: "waiting"; retryAt: number }
  | { kind: "granted"; epoch: number };
export type Authority = {
  enter: (input: Subject & { permitId: string }) => Promise<Admission>;
  leave: (input: { permitId: string }) => Promise<void>;
  read: (input: Subject) => Promise<AuthorityStatus>;
  move: (
    input: Subject & { to: HostedEnvironment }
  ) => Promise<AuthorityStatus>;
};

export const decideHolder = (
  owner: ProductionOwner,
  stored: HostedEnvironment | null
): HostedEnvironment => {
  if (owner === "operator") {
    return stored ?? "production";
  }
  return owner === "customer" ? "production" : "staging";
};

export const productionAccount = async (
  tx: DatabaseExecutor,
  subject: string
) => {
  // A staging-only account can have a holder without a production credential.
  const [record] = await tx
    .select({
      adminGrantedAt: platformAdmin.grantedAt,
      epoch: gmailLive.epoch,
      holder: gmailLive.holder,
      now: sql`clock_timestamp()`.mapWith(gmailLive.movedAt),
      organizationId: mailbox.organizationId,
      prodMailboxId: mailbox.id,
      teamHolder: teamEnvironment.holder,
    })
    .from(sql`(select ${subject}::text as subject) as account`)
    .leftJoin(
      gmailCredential,
      eq(gmailCredential.googleSubject, sql`account.subject`)
    )
    .leftJoin(mailbox, eq(mailbox.id, gmailCredential.mailboxId))
    .leftJoin(platformAdmin, eq(platformAdmin.userId, mailbox.ownerUserId))
    .leftJoin(
      teamEnvironment,
      eq(teamEnvironment.organizationId, mailbox.organizationId)
    )
    .leftJoin(gmailLive, eq(gmailLive.googleSubject, sql`account.subject`));
  let owner: ProductionOwner = "none";
  if (record.prodMailboxId !== null) {
    owner = record.adminGrantedAt ? "operator" : "customer";
  }
  return {
    owner,
    subject,
    ...record,
    teamHolder: record.organizationId
      ? (record.teamHolder ?? "production")
      : null,
  };
};

export const lockGmailLiveSubject = async (
  tx: DatabaseTransaction,
  subject: string
) => {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('gmail-live:' || ${subject}, 0))`
  );
};

type Account = Awaited<ReturnType<typeof productionAccount>>;
type Holder = Account & { holder: HostedEnvironment; epoch: number };
type ProductionWake = (mailboxId: string) => void | Promise<void>;

export const settleHolder = async (
  tx: DatabaseTransaction,
  account: Account,
  to?: HostedEnvironment
) => {
  const { owner, subject, prodMailboxId } = account;
  if (to && owner === "customer") {
    throw new ORPCError("FORBIDDEN");
  }
  if (to === "production" && owner === "none") {
    throw new ORPCError("BAD_REQUEST");
  }
  const previous = account.holder ?? decideHolder(owner, null);
  const holder = decideHolder(owner, to ?? account.teamHolder ?? previous);
  const moved = previous !== holder;
  // A first staging grant can follow an untracked production disconnect, so start
  // at epoch 1 to establish a fresh local history floor before syncing.
  const epoch =
    account.holder === null && holder === "staging"
      ? 1
      : (account.epoch ?? 0) + Number(moved);
  if (!account.holder) {
    await tx
      .insert(gmailLive)
      .values({ epoch, googleSubject: subject, holder });
  } else if (moved) {
    await tx
      .update(gmailLive)
      .set({ epoch, holder, movedAt: account.now })
      .where(eq(gmailLive.googleSubject, subject));
  }
  const wake = moved && holder === "production" ? prodMailboxId : null;
  if (wake) {
    await enqueueMailDispatch(tx, {
      kind: "gmail",
      mailboxId: wake,
      tasks: ["sync"],
    });
  }
  return { state: { ...account, epoch, holder }, wake };
};

const withLockedHolder = async <T>(
  {
    subject,
    to,
    onProductionWake,
    untouchedCustomer,
  }: Subject & {
    to?: HostedEnvironment;
    onProductionWake?: ProductionWake;
    untouchedCustomer?: T;
  },
  run: (tx: DatabaseTransaction, state: Holder) => Promise<T>
): Promise<T> => {
  const { value, wake } = await db.transaction(async (tx) => {
    await lockGmailLiveSubject(tx, subject);
    const account = await productionAccount(tx, subject);
    if (
      account.owner === "customer" &&
      !account.holder &&
      untouchedCustomer !== undefined
    ) {
      return { value: untouchedCustomer, wake: null };
    }
    if (to && account.organizationId) {
      throw new ORPCError("FORBIDDEN");
    }
    const settled = await settleHolder(tx, account, to);
    return { value: await run(tx, settled.state), wake: settled.wake };
  });
  if (wake) {
    await onProductionWake?.(wake);
  }
  return value;
};

const drainDeadline = async (
  tx: DatabaseExecutor,
  { adminGrantedAt, epoch, holder, now, subject }: Holder
) => {
  // A quick round trip can leave older work running in either environment.
  const [active] = await tx
    .select({ until: max(gmailLivePermit.expiresAt) })
    .from(gmailLivePermit)
    .where(
      and(
        eq(gmailLivePermit.googleSubject, subject),
        lt(gmailLivePermit.epoch, epoch),
        gt(gmailLivePermit.expiresAt, now)
      )
    );
  // An operator may have started untracked customer work just before promotion.
  const floor =
    holder === "staging" && adminGrantedAt
      ? adminGrantedAt.getTime() + PERMIT_MS
      : 0;
  const deadline = Math.max(floor, active.until?.getTime() ?? 0);
  return deadline > now.getTime() ? deadline : null;
};

const status = async (
  tx: DatabaseExecutor,
  account: Account
): Promise<AuthorityStatus> => {
  const holder = decideHolder(
    account.owner,
    account.teamHolder ?? account.holder
  );
  const epoch = account.epoch ?? (holder === "staging" ? 1 : 0);
  const deadline =
    account.holder === null
      ? null
      : await drainDeadline(tx, { ...account, epoch, holder });
  return {
    canMove: account.owner === "operator" && !account.organizationId,
    epoch,
    finishingBy: deadline === null ? null : new Date(deadline).toISOString(),
    holder,
  };
};

export const databaseAuthority = (
  caller: HostedEnvironment,
  onProductionWake?: ProductionWake
): Authority => ({
  async enter({ subject, permitId }) {
    if (caller === "production") {
      const account = await productionAccount(db, subject);
      if (account.teamHolder === "staging" && account.owner === "customer") {
        return { kind: "elsewhere" };
      }
      if (account.owner === "customer" && !account.holder) {
        return { kind: "untracked" };
      }
    }
    return await withLockedHolder<Admission>(
      {
        onProductionWake,
        subject,
        untouchedCustomer:
          caller === "production"
            ? { kind: "untracked" }
            : { kind: "elsewhere" },
      },
      async (tx, state) => {
        if (state.holder !== caller) {
          return { kind: "elsewhere" };
        }
        const { epoch, now } = state;
        await tx
          .delete(gmailLivePermit)
          .where(
            and(
              eq(gmailLivePermit.googleSubject, subject),
              lte(gmailLivePermit.expiresAt, now)
            )
          );
        const deadline = await drainDeadline(tx, state);
        if (deadline !== null) {
          return {
            kind: "waiting",
            retryAt: Math.min(now.getTime() + PERMIT_POLL_MS, deadline),
          };
        }
        await tx
          .insert(gmailLivePermit)
          .values({
            environment: caller,
            epoch,
            expiresAt: new Date(now.getTime() + PERMIT_MS),
            googleSubject: subject,
            id: permitId,
          })
          .onConflictDoNothing();
        return { epoch, kind: "granted" };
      }
    );
  },
  async leave({ permitId }) {
    await db
      .delete(gmailLivePermit)
      .where(
        and(
          eq(gmailLivePermit.id, permitId),
          eq(gmailLivePermit.environment, caller)
        )
      );
  },
  async move({ subject, to }) {
    return await withLockedHolder({ onProductionWake, subject, to }, status);
  },
  async read({ subject }) {
    const account = await productionAccount(db, subject);
    if (
      account.holder !== null &&
      decideHolder(account.owner, account.teamHolder ?? account.holder) !==
        account.holder
    ) {
      return await withLockedHolder({ onProductionWake, subject }, status);
    }
    return await status(db, account);
  },
});
